package whatsapp

import (
	"context"
	"errors"
	"fmt"
	"testing"
	"time"

	"go.mau.fi/whatsmeow/appstate"
	"go.mau.fi/whatsmeow/proto/waCommon"
	"go.mau.fi/whatsmeow/proto/waSyncAction"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"
	"wisp/internal/model"
	"wisp/internal/store"
)

type readCall struct {
	ids          []types.MessageID
	chat, sender types.JID
	kind         types.ReceiptType
}
type fakeReadTransport struct {
	calls   []readCall
	patches []appstate.PatchInfo
	fail    bool
}

func (f *fakeReadTransport) MarkRead(_ context.Context, ids []types.MessageID, _ time.Time, chat, sender types.JID, kind ...types.ReceiptType) error {
	f.calls = append(f.calls, readCall{append([]types.MessageID{}, ids...), chat, sender, kind[0]})
	if f.fail {
		return errors.New("offline")
	}
	return nil
}
func (f *fakeReadTransport) SendAppState(_ context.Context, patch appstate.PatchInfo) error {
	f.patches = append(f.patches, patch)
	return nil
}
func TestReadSyncModesRetryAndGroupSenders(t *testing.T) {
	s := mentionService(t)
	f := &fakeReadTransport{}
	s.readTransport = f
	chat := "123@g.us"
	save := func(id, sender string) {
		t.Helper()
		if _, err := s.store.SaveLive(model.Message{ID: id, WhatsAppID: id, ChatID: chat, SenderID: &sender, Timestamp: 10, Type: "chat"}, "G", "group"); err != nil {
			t.Fatal(err)
		}
	}
	if err := s.SetReadMode(store.ReadModeSelf); err != nil {
		t.Fatal(err)
	}
	save("one", "1@s.whatsapp.net")
	save("two", "2@lid")
	if _, err := s.store.MarkChatReadAndSync(chat, 2); err != nil {
		t.Fatal(err)
	}
	f.fail = true
	s.flushReadSync(context.Background())
	jobs, _ := s.store.ReadSyncJobs()
	if len(jobs) != 1 {
		t.Fatal("failed send lost")
	}
	f.calls = nil
	f.fail = false
	s.readBackoff = nil // elapsed backoff
	s.flushReadSync(context.Background())
	if len(f.calls) != 2 || f.calls[0].kind != types.ReceiptTypeReadSelf || f.calls[1].kind != types.ReceiptTypeReadSelf || f.calls[0].sender == f.calls[1].sender {
		t.Fatal(f.calls)
	}
	if len(f.patches) != 2 || !f.patches[0].Mutations[0].Value.GetMarkChatAsReadAction().GetRead() {
		t.Fatal(f.patches)
	}
	jobs, _ = s.store.ReadSyncJobs()
	if len(jobs) != 0 {
		t.Fatal(jobs)
	}
	s.SetReadMode(store.ReadModeReceipts)
	save("three", "1@s.whatsapp.net")
	s.store.MarkChatReadAndSync(chat, 3)
	s.flushReadSync(context.Background())
	if f.calls[len(f.calls)-1].kind != types.ReceiptTypeRead {
		t.Fatal(f.calls)
	}
	s.SetReadMode(store.ReadModeLocal)
	save("four", "1@s.whatsapp.net")
	s.store.MarkChatReadAndSync(chat, 4)
	count := len(f.calls)
	s.flushReadSync(context.Background())
	if len(f.calls) != count {
		t.Fatal("local mode sent receipt")
	}
}
func TestOwnDeviceReadsDistinguishedFromPartnerAndNoEcho(t *testing.T) {
	s := mentionService(t)
	chat := types.NewJID("123", types.DefaultUserServer)
	for _, id := range []string{"first", "second", "third"} {
		s.store.SaveLive(model.Message{ID: id, WhatsAppID: id, ChatID: chat.String(), Timestamp: 10, Type: "chat"}, "C", "private")
	}
	receipt := &events.Receipt{MessageSource: types.MessageSource{Chat: chat, IsFromMe: true}, Type: types.ReceiptTypeReadSelf, MessageIDs: []string{"first"}}
	s.handle(receipt)
	p, _ := s.store.ChatState(chat.String())
	if p.ReadSequence != 0 {
		t.Fatal("local mode imported read", p)
	}
	s.SetReadMode(store.ReadModeSelf)
	receipt.IsFromMe = false
	s.handle(receipt)
	p, _ = s.store.ChatState(chat.String())
	if p.ReadSequence != 0 {
		t.Fatal("partner cleared unread", p)
	}
	receipt.IsFromMe = true
	s.handle(receipt)
	p, _ = s.store.ChatState(chat.String())
	if p.ReadSequence != 1 {
		t.Fatal(p)
	}
	// The boundary is second, even though third arrived in the same second.
	s.handle(&events.MarkChatAsRead{JID: chat, Timestamp: time.Now(), Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(true), MessageRange: &waSyncAction.SyncActionMessageRange{LastMessageTimestamp: proto.Int64(10), Messages: []*waSyncAction.SyncActionMessage{{Key: &waCommon.MessageKey{ID: proto.String("second"), FromMe: proto.Bool(false)}}}}}})
	p, _ = s.store.ChatState(chat.String())
	if p.ReadSequence != 2 || p.FirstUnreadID != "third" {
		t.Fatal(p)
	}
	jobs, _ := s.store.ReadSyncJobs()
	if len(jobs) != 0 {
		t.Fatal("echo loop", jobs)
	}
	receipt.Type = types.ReceiptTypeDelivered
	receipt.MessageIDs = []string{"third"}
	s.handle(receipt)
	p, _ = s.store.ChatState(chat.String())
	if p.ReadSequence != 2 {
		t.Fatal(p)
	}
}

func TestOwnBoundaryUsesFromMeWithoutSendingOwnMessageReceipts(t *testing.T) {
	s := mentionService(t)
	f := &fakeReadTransport{}
	s.readTransport = f
	s.SetReadMode(store.ReadModeSelf)
	sender := "me@s.whatsapp.net"
	s.store.Save(model.Message{ID: "mine", WhatsAppID: "mine", ChatID: "123@g.us", SenderID: &sender, FromMe: 1, Timestamp: 20, Type: "chat"}, "G", "group")
	if _, err := s.store.MarkChatReadThrough("123@g.us", 0, "mine"); err != nil {
		t.Fatal(err)
	}
	s.flushReadSync(context.Background())
	if len(f.calls) != 0 || len(f.patches) != 1 {
		t.Fatal(f.calls, f.patches)
	}
	action := f.patches[0].Mutations[0].Value.GetMarkChatAsReadAction()
	key := action.GetMessageRange().GetMessages()[0].GetKey()
	if !action.GetRead() || !key.GetFromMe() || key.GetID() != "mine" || key.GetRemoteJID() != "123@g.us" || key.GetParticipant() != sender {
		t.Fatal(action)
	}
}
func TestAlreadyReadIncomingStillSynchronizesAndChunksReceipts(t *testing.T) {
	s := mentionService(t)
	f := &fakeReadTransport{}
	messages := []store.ReadSyncMessage{}
	for i := 0; i < 250; i++ {
		messages = append(messages, store.ReadSyncMessage{ID: fmt.Sprint(i), Chat: "123@s.whatsapp.net", Sender: "123@s.whatsapp.net", Timestamp: int64(i + 1)})
	}
	messages[len(messages)-1].Boundary = true
	if err := s.sendReadSync(context.Background(), f, store.ReadSyncJob{Mode: store.ReadModeSelf, Messages: messages}); err != nil {
		t.Fatal(err)
	}
	if len(f.calls) != 3 || len(f.calls[0].ids) != 100 || len(f.calls[1].ids) != 100 || len(f.calls[2].ids) != 50 {
		t.Fatal(f.calls)
	}
	for _, call := range f.calls {
		if call.kind != types.ReceiptTypeReadSelf {
			t.Fatal("private mode sent normal receipt", call)
		}
	}
}

func TestFailedReadSyncJobBacksOffInsteadOfRetryingEveryTick(t *testing.T) {
	s := mentionService(t)
	f := &fakeReadTransport{fail: true}
	s.readTransport = f
	s.SetReadMode(store.ReadModeSelf)
	sender := "123@s.whatsapp.net"
	if _, err := s.store.SaveLive(model.Message{ID: "one", WhatsAppID: "one", ChatID: sender, SenderID: &sender, Timestamp: 10, Type: "chat"}, "C", "private"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.store.MarkChatReadThrough(sender, 1, "one"); err != nil {
		t.Fatal(err)
	}
	s.flushReadSync(context.Background())
	if len(f.patches) != 1 {
		t.Fatal(f.patches)
	}
	s.flushReadSync(context.Background())
	if len(f.patches) != 1 {
		t.Fatal("backoff did not delay the retry", f.patches)
	}
	f.fail = false
	for _, b := range s.readBackoff {
		b.next = time.Time{}
	}
	s.flushReadSync(context.Background())
	if len(f.patches) != 2 {
		t.Fatal(f.patches)
	}
	jobs, _ := s.store.ReadSyncJobs()
	if len(jobs) != 0 {
		t.Fatal(jobs)
	}
	if len(s.readBackoff) != 0 {
		t.Fatal("successful send left backoff state", s.readBackoff)
	}
}
func TestDeletedLatestMessageCanBoundReadWithoutReceipt(t *testing.T) {
	s := mentionService(t)
	f := &fakeReadTransport{}
	s.readTransport = f
	s.SetReadMode(store.ReadModeSelf)
	s.store.Save(model.Message{ID: "deleted", WhatsAppID: "deleted", ChatID: "123@s.whatsapp.net", Type: "deleted", Timestamp: 20}, "C", "private")
	if _, err := s.store.MarkChatReadThrough("123@s.whatsapp.net", 0, "deleted"); err != nil {
		t.Fatal(err)
	}
	s.flushReadSync(context.Background())
	if len(f.calls) != 0 || len(f.patches) != 1 || f.patches[0].Mutations[0].Value.GetMarkChatAsReadAction().GetMessageRange().GetMessages()[0].GetKey().GetID() != "deleted" {
		t.Fatal(f.calls, f.patches)
	}
}

func TestRetryDoesNotLetNewerBoundaryOvertakeFailedChat(t *testing.T) {
	s := mentionService(t)
	f := &fakeReadTransport{fail: true}
	s.readTransport = f
	s.SetReadMode(store.ReadModeSelf)
	sender := "123@s.whatsapp.net"
	for i, id := range []string{"first", "second"} {
		s.store.SaveLive(model.Message{ID: id, WhatsAppID: id, ChatID: sender, SenderID: &sender, Timestamp: int64(i + 10), Type: "chat"}, "C", "private")
		if _, err := s.store.MarkChatReadThrough(sender, int64(i+1), id); err != nil {
			t.Fatal(err)
		}
	}
	s.flushReadSync(context.Background())
	if len(f.patches) != 1 {
		t.Fatal("newer boundary overtook failed read", f.patches)
	}
	f.fail = false
	s.readBackoff = nil // elapsed backoff
	s.flushReadSync(context.Background())
	if len(f.patches) != 3 {
		t.Fatal(f.patches)
	}
	jobs, _ := s.store.ReadSyncJobs()
	if len(jobs) != 0 {
		t.Fatal(jobs)
	}
}

func TestExplicitReadRevisitAndRemoteUnread(t *testing.T) {
	s := mentionService(t)
	f := &fakeReadTransport{}
	s.readTransport = f
	if err := s.SetReadMode(store.ReadModeSelf); err != nil {
		t.Fatal(err)
	}
	chat := types.NewJID("123", types.DefaultUserServer)
	if _, err := s.store.Save(model.Message{ID: "mine", WhatsAppID: "mine", ChatID: chat.String(), FromMe: 1, Type: "chat", Timestamp: 20}, "C", "private"); err != nil {
		t.Fatal(err)
	}
	visit := func(want int) {
		t.Helper()
		if _, err := s.store.MarkChatReadThrough(chat.String(), 0, "mine"); err != nil {
			t.Fatal(err)
		}
		s.flushReadSync(context.Background())
		if len(f.patches) != want {
			t.Fatalf("got %d patches, want %d", len(f.patches), want)
		}
	}
	visit(1)
	visit(1)
	s.handle(&events.MarkChatAsRead{JID: chat, Timestamp: time.Now(), Action: &waSyncAction.MarkChatAsReadAction{Read: proto.Bool(false)}})
	visit(2)
	visit(2)
}

func TestReadSyncBacklogDoesNotBlockOtherChat(t *testing.T) {
	s := mentionService(t)
	f := &fakeReadTransport{}
	s.readTransport = f
	if err := s.SetReadMode(store.ReadModeSelf); err != nil {
		t.Fatal(err)
	}
	enqueue := func(chat string) {
		if _, err := s.store.SaveLive(model.Message{ID: chat, WhatsAppID: chat, ChatID: chat, SenderID: &chat, Timestamp: 10, Type: "chat"}, "C", "private"); err != nil {
			t.Fatal(err)
		}
		if _, err := s.store.MarkChatReadThrough(chat, 1, chat); err != nil {
			t.Fatal(err)
		}
	}
	enqueue("123@s.whatsapp.net")
	if _, err := s.store.DB.Exec(`WITH RECURSIVE n(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM n WHERE i<99)
 INSERT INTO read_sync_jobs(chat_id,mode,payload) SELECT chat_id,mode,payload FROM read_sync_jobs,n WHERE id=1`); err != nil {
		t.Fatal(err)
	}
	enqueue("456@s.whatsapp.net")
	s.recordReadSyncFailure(1)
	s.flushReadSync(context.Background())
	if len(f.calls) != 1 || f.calls[0].chat.String() != "456@s.whatsapp.net" {
		t.Fatalf("calls: %v", f.calls)
	}
	jobs, err := s.store.ReadSyncJobs()
	if err != nil || len(jobs) != 100 {
		t.Fatalf("remaining %d %v", len(jobs), err)
	}
	for i, j := range jobs {
		if j.ID != int64(i+1) {
			t.Fatal("order changed")
		}
	}
}

func TestReadSyncRotateBlockedBatch(t *testing.T) {
	s := mentionService(t)
	f := &fakeReadTransport{}
	s.readTransport = f
	if err := s.SetReadMode(store.ReadModeSelf); err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 101; i++ {
		chat := fmt.Sprintf("%d@s.whatsapp.net", i)
		if _, err := s.store.SaveLive(model.Message{ID: chat, WhatsAppID: chat, ChatID: chat, SenderID: &chat, Timestamp: 10, Type: "chat"}, "C", "private"); err != nil {
			t.Fatal(err)
		}
		if _, err := s.store.MarkChatReadThrough(chat, 1, chat); err != nil {
			t.Fatal(err)
		}
		if i <= 100 {
			s.recordReadSyncFailure(int64(i))
		}
	}
	s.flushReadSync(context.Background())
	if len(f.calls) != 0 {
		t.Fatal("unexpected send")
	}
	s.flushReadSync(context.Background())
	if len(f.calls) != 1 || f.calls[0].chat.String() != "101@s.whatsapp.net" {
		t.Fatalf("calls: %v", f.calls)
	}
}

func TestInvalidReadPayloadIsolatedUntilRepair(t *testing.T) {
	s := mentionService(t)
	f := &fakeReadTransport{}
	s.readTransport = f
	if err := s.SetReadMode(store.ReadModeSelf); err != nil {
		t.Fatal(err)
	}
	enqueue := func(chat, id string, seq int64) {
		t.Helper()
		if _, err := s.store.SaveLive(model.Message{ID: id, WhatsAppID: id, ChatID: chat, SenderID: &chat, Timestamp: seq, Type: "chat"}, "C", "private"); err != nil {
			t.Fatal(err)
		}
		if _, err := s.store.MarkChatReadThrough(chat, seq, id); err != nil {
			t.Fatal(err)
		}
	}
	const a, b = "123@s.whatsapp.net", "456@s.whatsapp.net"
	enqueue(a, "first", 1)
	var original string
	if err := s.store.DB.QueryRow("SELECT payload FROM read_sync_jobs WHERE id=1").Scan(&original); err != nil {
		t.Fatal(err)
	}
	set := func(payload string) {
		t.Helper()
		if _, err := s.store.DB.Exec("UPDATE read_sync_jobs SET payload=? WHERE id=1", payload); err != nil {
			t.Fatal(err)
		}
	}
	set("{")
	enqueue(a, "second", 2)
	enqueue(b, "other", 1)
	s.flushReadSync(context.Background())
	s.flushReadSync(context.Background())
	if len(f.calls) != 1 || f.calls[0].chat.String() != b || s.readBackoff[1] == nil {
		t.Fatalf("calls=%v backoff=%v", f.calls, s.readBackoff)
	}
	for _, bad := range []string{"{", "null", "[]", "[{}]", `[{"id":"a","chat":"b"},42]`} {
		set(bad)
		jobs, err := s.store.ReadSyncJobs()
		if err != nil || len(jobs) != 2 || !jobs[0].InvalidPayload || len(jobs[0].Messages) != 0 || jobs[1].InvalidPayload {
			t.Fatalf("payload %q: jobs=%v err=%v", bad, jobs, err)
		}
	}
	set(original)
	delete(s.readBackoff, 1)
	s.flushReadSync(context.Background())
	if len(f.calls) != 3 || f.calls[1].ids[0] != "first" || f.calls[2].ids[0] != "second" {
		t.Fatalf("order after repair: %v", f.calls)
	}
	if jobs, err := s.store.ReadSyncJobs(); err != nil || len(jobs) != 0 {
		t.Fatal(jobs, err)
	}
}
