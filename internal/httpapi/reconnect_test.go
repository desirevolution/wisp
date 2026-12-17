package httpapi

import (
	"encoding/json"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"wisp/internal/events"
	"wisp/internal/model"
	"wisp/internal/whatsapp"
)

func BenchmarkReconnect(b *testing.B) {
	_, h := newTestHandler(b)
	for _, n := range []int{50, 200} {
		b.Run(strconv.Itoa(n), func(b *testing.B) {
			var query strings.Builder
			for i := range n {
				query.WriteString("&message_id=" + strconv.Itoa(i))
			}
			for b.Loop() {
				for _, kind := range []string{"edits", "reactions"} {
					w := httptest.NewRecorder()
					h.ServeHTTP(w, httptest.NewRequest("GET", "/api/chats/c/"+kind+"?"+query.String(), nil))
					if w.Code != 200 || strings.Count(w.Body.String(), `"message_id"`) != n {
						b.Fatal(w.Code, w.Body)
					}
				}
			}
		})
	}
}

func TestReconnectMatchesSingleReads(t *testing.T) {
	st, h := newTestHandler(t)
	wa := whatsapp.New(st, events.New(), whatsapp.Options{})
	if _, err := st.Save(model.Message{ID: "m", WhatsAppID: "m", ChatID: "c", Type: "chat", Body: "first", Timestamp: 1}, "Chat", "private"); err != nil {
		t.Fatal(err)
	}
	for i, body := range []string{"second", "third"} {
		if _, err := st.SaveEdit(model.MessageEdit{ChatID: "c", MessageID: "m", TimestampMS: int64(2000 + i), Body: body, Type: "chat", Raw: []byte(body)}); err != nil {
			t.Fatal(err)
		}
	}
	for i, id := range []string{"m", "removed", "removed"} {
		emoji := "👍"
		if i == 2 {
			emoji = ""
		}
		if _, err := st.SaveReaction(model.Reaction{ChatID: "c", MessageID: id, ActorID: "1@s.whatsapp.net", ActorName: "Alice", Emoji: emoji, TimestampMS: int64(i + 1)}); err != nil {
			t.Fatal(err)
		}
	}
	for _, kind := range []string{"edits", "reactions"} {
		get := func(query string, code int) string {
			t.Helper()
			w := httptest.NewRecorder()
			h.ServeHTTP(w, httptest.NewRequest("GET", "/api/chats/c/"+kind+"?"+query, nil))
			if w.Code != code {
				t.Fatalf("%s: %d %s", kind, w.Code, w.Body)
			}
			return strings.TrimSpace(w.Body.String())
		}
		if get("", 200) != "[]" {
			t.Fatal("empty response")
		}
		get(strings.Repeat("&message_id=m", 201), 400)
		var want []any
		var query string
		for _, id := range []string{"removed", "m", "unknown", "m"} {
			query += "&message_id=" + id
			var state any
			var err error
			if kind == "edits" {
				state, err = wa.EditState(t.Context(), "c", id)
			} else {
				state, err = wa.ReactionState(t.Context(), "c", id)
			}
			if err != nil {
				t.Fatal(err)
			}
			want = append(want, state)
		}
		data, err := json.Marshal(want)
		if err != nil {
			t.Fatal(err)
		}
		if got := get(query, 200); got != string(data) {
			t.Fatalf("%s: got %s want %s", kind, got, data)
		}
	}
}
