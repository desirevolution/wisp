package whatsapp

import (
	waCommon "go.mau.fi/whatsmeow/proto/waCommon"
	waE2E "go.mau.fi/whatsmeow/proto/waE2E"
	waHistorySync "go.mau.fi/whatsmeow/proto/waHistorySync"
	waWeb "go.mau.fi/whatsmeow/proto/waWeb"
	"google.golang.org/protobuf/proto"
	"strconv"
	"testing"
	"wisp/internal/model"
	"wisp/internal/store"
)

func replayConversation(n int) *waHistorySync.Conversation {
	conv := &waHistorySync.Conversation{ID: proto.String("g@g.us"), Name: proto.String("Group")}
	for i := range n {
		id := "history-" + strconv.Itoa(i)
		w := &waWeb.WebMessageInfo{Key: &waCommon.MessageKey{ID: proto.String(id), Participant: proto.String("12@lid")}, MessageTimestamp: proto.Uint64(uint64(i + 1)), Message: &waE2E.Message{Conversation: proto.String("hello")}}
		conv.Messages = append(conv.Messages, &waHistorySync.HistorySyncMsg{Message: w})
	}
	return conv
}

func BenchmarkHistoryReplay(b *testing.B) {
	s := mentionService(b)
	conv := replayConversation(50)
	if n := s.importConversation(conv, true); n != 50 {
		b.Fatalf("initial import: %d", n)
	}
	for b.Loop() {
		s.importConversation(conv, true)
	}
}

func TestReplayCountsRestorationOnce(t *testing.T) {
	s := mentionService(t)
	conv := replayConversation(2)
	if _, err := s.store.SaveDeletion(store.Deletion{ChatID: "g@g.us", MessageID: "history-0", Timestamp: 4}, "12@lid", false); err != nil {
		t.Fatal(err)
	}
	if _, err := s.store.SaveEdit(model.MessageEdit{ChatID: "g@g.us", MessageID: "history-1", Body: "updated", Type: "chat", TimestampMS: 5000, Raw: []byte("updated")}); err != nil {
		t.Fatal(err)
	}
	id, ch := s.bus.Subscribe()
	defer s.bus.Unsubscribe(id)
	for _, tc := range []struct{ imported, edits int }{{2, 1}, {0, 0}} {
		want := tc.imported
		total, _, _ := s.importHistoryBatch([]*waHistorySync.Conversation{conv}, true)
		if total != want {
			t.Fatalf("imported %d want %d", total, want)
		}
		edits := 0
		for len(ch) > 0 {
			if (<-ch).Type == "edit" {
				edits++
			}
		}
		if edits != tc.edits {
			t.Fatalf("imported=%d edits=%d", total, edits)
		}
	}
	m, err := s.store.MessageByID("history-0")
	if err != nil || !m.Deleted || m.Body != "hello" {
		t.Fatal(m, err)
	}
}

func TestReplayRefreshesSideData(t *testing.T) {
	s := mentionService(t)
	conv := replayConversation(1)
	w := conv.Messages[0].Message
	image := &waE2E.ImageMessage{DirectPath: proto.String("/first"), Mimetype: proto.String("image/jpeg")}
	w.Message = &waE2E.Message{ImageMessage: image}
	if n := s.importConversation(conv, true); n != 1 {
		t.Fatal(n)
	}
	image.DirectPath = proto.String("/new")
	w.Reactions = []*waWeb.Reaction{{Key: &waCommon.MessageKey{ID: proto.String("rx"), Participant: proto.String("33@lid")}, Text: proto.String("👍"), SenderTimestampMS: proto.Int64(5000)}}
	if n := s.importConversation(conv, true); n != 0 {
		t.Fatal(n)
	}
	raw, err := s.store.MediaPayload("history-0")
	if err != nil {
		t.Fatal(err)
	}
	var saved waE2E.Message
	if err := proto.Unmarshal(raw, &saved); err != nil || saved.GetImageMessage().GetDirectPath() != "/new" {
		t.Fatal("missing refreshed media", err)
	}
	state, err := s.store.ReactionState(t.Context(), "g@g.us", "history-0")
	if err != nil || len(state.Reactions) != 1 || state.Reactions[0].Emoji != "👍" {
		t.Fatal(state, err)
	}
}
