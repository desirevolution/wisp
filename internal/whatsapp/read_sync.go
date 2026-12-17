package whatsapp

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log"
	"log/slog"
	"time"

	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	buspkg "wisp/internal/events"
	"wisp/internal/store"
)

type readSyncTransport interface {
	MarkRead(context.Context, []types.MessageID, time.Time, types.JID, types.JID, ...types.ReceiptType) error
	SendAppState(context.Context, appstate.PatchInfo) error
}

// A failing app-state patch (e.g. WhatsApp 500 on regular_low) must not be
// retried every 15 s forever: each failure doubles the delay up to 10 min.
// A completed collection recovery clears the map, because the rebuilt state
// may accept the patch again.
type readSyncBackoff struct {
	failures int
	next     time.Time
}

func readSyncBackoffDelay(failures int) time.Duration {
	delay := 15 * time.Second
	for i := 1; i < failures; i++ {
		delay *= 2
		if delay >= 10*time.Minute {
			return 10 * time.Minute
		}
	}
	return delay
}

func (s *Service) recordReadSyncFailure(jobID int64) time.Duration {
	s.readBackoffMu.Lock()
	defer s.readBackoffMu.Unlock()
	b := s.readBackoff[jobID]
	if b == nil {
		b = &readSyncBackoff{}
		s.readBackoff[jobID] = b
	}
	b.failures++
	b.next = time.Now().Add(readSyncBackoffDelay(b.failures))
	return time.Until(b.next).Round(time.Second)
}

func (s *Service) WakeReadSync() {
	select {
	case s.readWake <- struct{}{}:
	default:
	}
}
func (s *Service) SetReadMode(mode string) error {
	s.readSyncMu.Lock()
	defer s.readSyncMu.Unlock()
	err := s.store.SetReadMode(mode)
	if err == nil && mode == store.ReadModeLocal {
		s.resetReadRecovery()
	}
	return err
}
func (s *Service) runReadSync(ctx context.Context) {
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-s.readWake:
		case <-ticker.C:
		}
		if s.processReadRecovery(ctx) {
			s.flushReadSync(ctx)
		}
	}
}
func (s *Service) flushReadSync(ctx context.Context) {
	if s.readRecoveryPending() {
		return
	}
	transport := s.readTransport
	if transport == nil {
		if s.client == nil || !s.client.IsConnected() {
			return
		}
		transport = s.client
	}
	jobs, err := s.store.ReadSyncBatch(s.readCursor)
	if err != nil {
		log.Printf("[read-sync] event=load_failed error=%q", err)
		return
	}
	s.readCursor = 0
	if len(jobs) == store.ReadSyncBatchSize {
		s.readCursor = jobs[len(jobs)-1].ID
	}
	failedChats := make(map[string]bool)
	for _, job := range jobs {
		if failedChats[job.Chat] {
			continue
		}
		if ctx.Err() != nil || s.readRecoveryPending() {
			return
		}
		s.readBackoffMu.Lock()
		b := s.readBackoff[job.ID]
		s.readBackoffMu.Unlock()
		if b != nil && time.Now().Before(b.next) {
			// Wait out the backoff; other jobs of this chat share the same patch.
			failedChats[job.Chat] = true
			continue
		}
		if job.InvalidPayload {
			delay := s.recordReadSyncFailure(job.ID)
			log.Printf("[read-sync] event=invalid_payload job=%d retry_in=%s", job.ID, delay)
			failedChats[job.Chat] = true
			continue
		}
		sent, sendErr := s.sendQueuedRead(ctx, transport, job)
		err = sendErr
		if err != nil {
			delay := s.recordReadSyncFailure(job.ID)
			log.Printf("[read-sync] event=send_failed job=%d mode=%s retry_in=%s error=%q", job.ID, job.Mode, delay, sendErr)
			if isReadAppStateHashError(sendErr) {
				s.queueReadRecovery(sendErr, false)
				return // regular_low is shared by all chats; stop the failure storm.
			}
			// Keep per-chat order on retries, while other chats can make progress.
			failedChats[job.Chat] = true
			continue
		}
		s.readBackoffMu.Lock()
		delete(s.readBackoff, job.ID)
		s.readBackoffMu.Unlock()
		if !sent {
			continue
		}
		if err = s.store.CompleteReadSync(job.ID); err != nil {
			log.Printf("[read-sync] event=ack_failed job=%d error=%q", job.ID, err)
			return
		}
		slog.Debug("[read-sync]", "event", "sent", "job", job.ID, "mode", job.Mode, "messages", len(job.Messages))
	}
}

// Lock per job so changing the mode can interrupt a large retry backlog.
func (s *Service) sendQueuedRead(ctx context.Context, transport readSyncTransport, job store.ReadSyncJob) (bool, error) {
	s.readSyncMu.Lock()
	defer s.readSyncMu.Unlock()
	if s.store.ReadMode() != job.Mode || job.Mode == store.ReadModeLocal {
		return false, nil
	}
	// A mode change may already have canceled this job, then changed back.
	var exists int
	if err := s.store.DB.QueryRow(`SELECT 1 FROM read_sync_jobs WHERE id=?`, job.ID).Scan(&exists); err == sql.ErrNoRows {
		return false, nil
	} else if err != nil {
		return false, err
	}
	sendCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	err := s.sendReadSync(sendCtx, transport, job)
	return err == nil, err
}
func (s *Service) sendReadSync(ctx context.Context, transport readSyncTransport, job store.ReadSyncJob) error {
	receiptType := types.ReceiptTypeReadSelf
	if job.Mode == store.ReadModeReceipts {
		receiptType = types.ReceiptTypeRead
	}
	// Receipts are for incoming messages only. A whole-chat app-state boundary
	// may be an own message, and must retain FromMe and its original address.
	type group struct {
		chat, sender types.JID
		ids          []types.MessageID
	}
	groups := map[string]*group{}
	order := []string{}
	latest := map[string]store.ReadSyncMessage{}
	boundaries := []store.ReadSyncMessage{}
	for _, m := range job.Messages {
		chat, err := types.ParseJID(m.Chat)
		if err != nil {
			return err
		}
		if chat.Server != types.DefaultUserServer && chat.Server != types.HiddenUserServer && chat.Server != types.GroupServer {
			continue
		}
		if m.Boundary {
			boundaries = append(boundaries, m)
		}
		if previous, ok := latest[m.Chat]; !ok || m.Timestamp >= previous.Timestamp {
			latest[m.Chat] = m
		}
		if m.FromMe || m.SkipReceipt {
			continue
		}
		sender, err := types.ParseJID(m.Sender)
		if m.Sender != "" && err != nil {
			return err
		}
		if chat.Server == types.GroupServer && sender.IsEmpty() {
			return fmt.Errorf("missing group sender")
		}
		key := chat.String() + "/" + sender.String()
		g := groups[key]
		if g == nil {
			g = &group{chat: chat, sender: sender}
			groups[key] = g
			order = append(order, key)
		}
		g.ids = append(g.ids, m.ID)
	}
	if len(boundaries) == 0 {
		for _, m := range latest {
			boundaries = append(boundaries, m)
		}
	}
	// Do the own-device chat update first, independently of sender receipts.
	for _, m := range boundaries {
		chat, _ := types.ParseJID(m.Chat)
		key := &waCommon.MessageKey{RemoteJID: proto.String(m.Chat), FromMe: proto.Bool(m.FromMe), ID: proto.String(m.ID)}
		if chat.Server == types.GroupServer {
			key.Participant = proto.String(m.Sender)
		}
		if err := transport.SendAppState(ctx, appstate.BuildMarkChatAsRead(chat, true, time.Unix(m.Timestamp, 0), key)); err != nil {
			return fmt.Errorf("synchronize chat read boundary: %w", err)
		}
		s.noteReadStateSuccess()
	}
	now := time.Now()
	for _, key := range order {
		g := groups[key]
		for offset := 0; offset < len(g.ids); offset += 100 {
			end := min(offset+100, len(g.ids))
			// Normal mode still honors the account's receipt privacy setting.
			if err := transport.MarkRead(ctx, g.ids[offset:end], now, g.chat, g.sender, receiptType); err != nil {
				return fmt.Errorf("send %s receipt: %w", receiptType, err)
			}
		}
	}

	return nil
}
func (s *Service) publishRemoteRead(chat string, ids []string, before, readAt int64) {
	p, err := s.store.RemoteReadBoundary(chat, ids, before, readAt)
	if errors.Is(err, sql.ErrNoRows) {
		return
	}
	if err != nil {
		log.Printf("[read-sync] event=receive_failed error=%q", err)
		return
	}
	s.bus.Publish(buspkg.Event{Type: "unread", Data: p})
}
func (s *Service) onReadReceipt(e *events.Receipt) {
	if e == nil || s.store.ReadMode() == store.ReadModeLocal || !e.IsFromMe {
		return
	}
	if e.Type != types.ReceiptTypeRead && e.Type != types.ReceiptTypeReadSelf {
		return
	}
	// IsFromMe describes the reader of a receipt, not the message author.
	chat := s.canonicalJID(context.Background(), e.Chat).ToNonAD().String()
	s.publishRemoteRead(chat, e.MessageIDs, 0, 0)
}
func (s *Service) onChatRead(e *events.MarkChatAsRead) {
	if e == nil || s.store.ReadMode() == store.ReadModeLocal || e.Action == nil || e.Action.Read == nil {
		return
	}
	if !e.Action.GetRead() {
		chat := s.store.ResolveChat(s.canonicalJID(context.Background(), e.JID).ToNonAD().String())
		if err := s.store.ForgetReadSync(chat); err != nil {
			log.Printf("[read-sync] event=reset_failed error=%q", err)
			return
		}
		s.bus.Publish(buspkg.Event{Type: "read-reset", Data: map[string]string{"chat_id": chat}})
		return
	}
	messageRange := e.Action.GetMessageRange()
	if messageRange == nil {
		return
	}
	ids := []string{}
	for _, m := range messageRange.GetMessages() {
		// A known own key is also a valid whole-chat boundary. The store
		// resolves its preceding incoming messages without treating it as one.
		if key := m.GetKey(); key != nil && key.GetID() != "" {
			ids = append(ids, key.GetID())
		}
	}
	chat := s.canonicalJID(context.Background(), e.JID).ToNonAD().String()
	s.publishRemoteRead(chat, ids, messageRange.GetLastMessageTimestamp(), e.Timestamp.Unix())
}
