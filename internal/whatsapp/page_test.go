package whatsapp

import (
	"strconv"
	"testing"
	"wisp/internal/model"
)

func BenchmarkMessagePage(b *testing.B) {
	for _, n := range []int{50, 200} {
		b.Run(strconv.Itoa(n), func(b *testing.B) {
			s := mentionService(b)
			rows := make([]map[string]any, n)
			for i := range rows {
				id := strconv.Itoa(i + 1)
				if _, err := s.store.Save(model.Message{ID: id, WhatsAppID: id, ChatID: "chat", Type: "chat", Body: "hello", Timestamp: 123}, "Chat", "private"); err != nil {
					b.Fatal(err)
				}
				rows[i] = map[string]any{"id": id, "chat_id": "chat", "body": "hello"}
			}
			for b.Loop() {
				if err := s.ResolveMentionRows(b.Context(), rows, "chat_id", "body", "id"); err != nil {
					b.Fatal(err)
				}
			}
			if rows[n-1]["deleted"] != false {
				b.Fatal("incomplete page")
			}
		})
	}
}
