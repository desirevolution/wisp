package store

import (
	"testing"
	"wisp/internal/model"
)

func TestPageIsolatesBrokenQuote(t *testing.T) {
	s := contextStore(t)
	for _, id := range []string{"bad", "good"} {
		m := model.Message{ID: id, WhatsAppID: id, ChatID: "c", Type: "chat", Timestamp: 10, Reply: &model.Quote{ChatID: "other", MessageID: "target"}}
		if _, err := s.Save(m, "Chat", "private"); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := s.DB.Exec(`UPDATE message_context SET reply_json='{' WHERE message_id='bad';
 INSERT INTO message_deletions VALUES ('c','good',11),('other','target',12);
 INSERT INTO reaction_versions VALUES ('c','bad',3),('other','bad',8);
 INSERT INTO message_edits VALUES ('other','target',11000,'a','new','chat','[]',X'00')`); err != nil {
		t.Fatal(err)
	}
	rows := []map[string]any{{"chat_id": "c", "id": "bad"}, {"chat_id": "c", "id": "good", "timestamp": int64(10)}, {"chat_id": "other", "id": "bad"}}
	if err := s.EnrichMessageRows(t.Context(), rows); err != nil {
		t.Fatal(err)
	}
	if rows[0]["reply"] != nil || rows[0]["reaction_version"] != int64(3) || rows[2]["reaction_version"] != int64(8) {
		t.Fatal(rows)
	}
	if r, ok := rows[0]["reactions"].([]model.Reaction); !ok || r == nil || len(r) != 0 {
		t.Fatal(rows)
	}
	q, ok := rows[1]["reply"].(*model.Quote)
	if !ok || !q.Deleted || !q.OriginalEdited || rows[1]["deleted"] != true {
		t.Fatal(rows)
	}
}
