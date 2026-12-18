package whatsapp

import (
	"context"
	"log"
	"log/slog"
	"sort"
	"time"

	waHistorySync "go.mau.fi/whatsmeow/proto/waHistorySync"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"

	buspkg "wisp/internal/events"
	"wisp/internal/model"
)

func (s *Service) onHistory(e *events.HistorySync) {
	if e.Data == nil {
		return
	}
	onDemand := e.Data.GetSyncType() == waHistorySync.HistorySync_ON_DEMAND
	if names := e.Data.GetPushnames(); len(names) > 0 {
		s.client.DangerousInternals().HandleHistoricalPushNames(context.Background(), names)
		slog.Debug("[history-names]", "event", "applied", "count", len(names))
	}
	if !onDemand {
		s.setSync(true, "importing_history")
	}
	total, skipped, limited := s.importHistoryBatch(e.Data.GetConversations(), onDemand)
	log.Printf("[wisp] history sync type=%s conversations=%d imported=%d skipped=%d limited_chats=%d\n", e.Data.GetSyncType().String(), len(e.Data.GetConversations()), total, skipped, limited)
	// One coarse event is enough for the browser to refresh the chat list. Do not
	// emit thousands of message events while importing history.
	s.bus.Publish(buspkg.Event{Type: "metadata", Data: map[string]any{"reason": "history_sync", "imported": total}})
	if !onDemand {
		s.scheduleInitialSyncFinalize()
	}
	if onDemand {
		// Wake only the waiters whose chat is part of this batch; an unrelated
		// on-demand batch must not make a pending fetch report success.
		batch := map[string]bool{}
		for _, conv := range e.Data.GetConversations() {
			batch[s.store.ResolveChat(conv.GetID())] = true
			if pn := conv.GetPnJID(); pn != "" {
				batch[s.store.ResolveChat(pn)] = true
			}
		}
		s.historyMu.Lock()
		for chat, waiters := range s.historyWait {
			if !batch[s.store.ResolveChat(chat)] {
				continue
			}
			for _, ch := range waiters {
				close(ch)
			}
			delete(s.historyWait, chat)
		}
		s.historyMu.Unlock()
	}
}

// The bootstrap budget admits new chats without removing anything already in
// Wisp. A relink starts a new budget, while additional batches share it.
func (s *Service) importHistoryBatch(conversations []*waHistorySync.Conversation, onDemand bool) (total, skipped, limited int) {
	if !onDemand {
		s.historyImportMu.Lock()
		defer s.historyImportMu.Unlock()
		conversations = newestHistoryConversations(conversations)
	}
	for _, conv := range conversations {
		if conv == nil || shouldIgnoreHistoryChat(conv.GetID()) {
			skipped++
			continue
		}
		newChat := false
		var chat types.JID
		if !onDemand {
			chat = s.historyChatJID(conv)
			if chat.IsEmpty() {
				skipped++
				continue
			}
			exists, err := s.store.ChatExists(chat.String())
			if err != nil {
				log.Printf("[history] local chat lookup failed: %v\n", err)
				skipped++
				continue
			}
			newChat = !exists
			if newChat && s.bootstrapNewChats >= s.initialChatLimit {
				limited++
				continue
			}
		}
		n := s.importConversation(conv, onDemand)
		if n < 0 {
			skipped++
			continue
		}
		total += n
		if newChat {
			// A revoke can create a chat with a placeholder even when n is zero.
			exists, err := s.store.ChatExists(chat.String())
			if err != nil {
				log.Printf("[history] imported chat lookup failed: %v\n", err)
			}
			if n > 0 || exists {
				s.bootstrapNewChats++
			}
		}
	}
	return total, skipped, limited
}

func newestHistoryConversations(conversations []*waHistorySync.Conversation) []*waHistorySync.Conversation {
	sorted := append([]*waHistorySync.Conversation(nil), conversations...)
	latest := make(map[*waHistorySync.Conversation]uint64, len(sorted))
	for _, conv := range sorted {
		for _, msg := range conv.GetMessages() {
			latest[conv] = max(latest[conv], msg.GetMessage().GetMessageTimestamp())
		}
	}
	sort.SliceStable(sorted, func(i, j int) bool { return latest[sorted[i]] > latest[sorted[j]] })
	return sorted
}

// scheduleInitialSyncFinalize debounces WhatsApp's bootstrap HistorySync batches.
// A fresh pairing commonly delivers several batches seconds apart; marking the
// bootstrap complete after the first batch can expose a temporary hole in the UI.
func (s *Service) scheduleInitialSyncFinalize() {
	s.initialSyncMu.Lock()
	s.initialSyncGeneration++
	generation := s.initialSyncGeneration
	s.initialSyncMu.Unlock()
	s.setSync(true, "settling_history")
	go func() {
		timer := time.NewTimer(8 * time.Second)
		defer timer.Stop()
		select {
		case <-timer.C:
		case <-s.rootCtx.Done():
			return
		}
		s.initialSyncMu.Lock()
		if generation != s.initialSyncGeneration {
			s.initialSyncMu.Unlock()
			return
		}
		s.initialSyncMu.Unlock()
		s.finalizeInitialSync(generation)
	}()
}

func (s *Service) finalizeInitialSync(generation uint64) {
	s.setSync(true, "checking_history")
	chats, err := s.store.RecentChatIDs(s.initialChatLimit)
	if err != nil {
		log.Printf("[initial-sync] chat list failed: %v\n", err)
		s.bus.Publish(buspkg.Event{Type: "connection", Data: s.endSyncStatus()})
		return
	}
	if updated, err := s.backfillHistorySenderNames(); err != nil {
		log.Printf("[initial-sync] sender-name backfill failed: %v\n", err)
	} else if updated > 0 {
		s.bus.Publish(buspkg.Event{Type: "metadata", Data: map[string]any{"reason": "sender_names", "updated": updated}})
	}

	checked, healed := 0, 0
	for _, id := range chats {
		if s.rootCtx.Err() != nil {
			return
		}
		if id == "" {
			continue
		}
		checked++
		if s.healInitialGap(id) {
			healed++
		}
	}
	log.Printf("[initial-sync] ready generation=%d checked_chats=%d healed_chats=%d\n", generation, checked, healed)
	s.bus.Publish(buspkg.Event{Type: "connection", Data: s.endSyncStatus()})
	s.bus.Publish(buspkg.Event{Type: "metadata", Data: map[string]any{"reason": "initial_sync_ready", "checked_chats": checked, "healed_chats": healed}})
}

func (s *Service) backfillHistorySenderNames() (int, error) {
	ids, err := s.store.MissingSenderNameIDs()
	if err != nil {
		return 0, err
	}
	updated := 0
	ctx := context.Background()
	for _, raw := range ids {
		jid, err := types.ParseJID(raw)
		if err != nil {
			continue
		}
		jid = s.canonicalJID(ctx, jid)
		name := s.contactName(ctx, jid, "")
		if name == "" {
			continue
		}
		n, err := s.store.UpdateSenderName(raw, name)
		if err != nil {
			return updated, err
		}
		updated += n
	}
	return updated, nil
}

// endSyncStatus clears the sync flags and returns a snapshot to publish.
func (s *Service) endSyncStatus() model.Status {
	s.mu.Lock()
	s.status.Syncing = false
	s.status.SyncPhase = ""
	s.status.InitialBootstrap = false
	s.lastEvent = time.Now()
	status := s.status
	s.mu.Unlock()
	return status
}
