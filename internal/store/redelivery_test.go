package store

import (
	"testing"
	"wisp/internal/model"
)

func TestRedeliverySkipsIdenticalDataButAcceptsNewContext(t *testing.T) {
	s := contextStore(t)
	m := model.Message{ChatID: "c", ID: "one", WhatsAppID: "one", Body: "Text", Type: "chat", Timestamp: 10, Raw: []byte("original")}
	save := func(name string) {
		t.Helper()
		if _, err := s.Save(m, name, "private"); err != nil {
			t.Fatal(err)
		}
		if err := s.UpdateChatName(m.ChatID, name); err != nil {
			t.Fatal(err)
		}
	}
	changes := func() int64 {
		var n int64
		if err := s.DB.QueryRow("SELECT total_changes()").Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	save("Name")
	before := changes()
	save("Name")
	if changes() != before {
		t.Fatal("unchanged redelivery updated SQLite")
	}
	m.Raw = nil
	m.HistoryRaw = []byte("history")
	m.MentionJIDs = []string{"a"}
	save("Renamed")
	m.HistoryRaw = nil
	m.MentionJIDs = nil
	save("")
	var raw, history, mentions string
	if err := s.DB.QueryRow("SELECT raw_payload,history_payload,jids_json FROM message_context JOIN message_mentions USING(message_id) WHERE message_id='one'").Scan(&raw, &history, &mentions); err != nil {
		t.Fatal(err)
	}
	if raw != "original" || history != "history" || mentions != `["a"]` || s.ChatName("c") != "Renamed" {
		t.Fatal(raw, history, mentions, s.ChatName("c"))
	}
}
