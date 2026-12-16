package httpapi

import (
	"encoding/json"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"wisp/internal/events"
	"wisp/internal/model"
	"wisp/internal/store"
	"wisp/internal/whatsapp"
)

// The same JSON is checked by tests/api-contract.ts without running Go.
func TestFrontendContract(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "contract.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	bus := events.New()
	handler := New(st, whatsapp.New(st, bus, whatsapp.Options{}), bus, nil, nil, nil, "").Handler()
	actual := map[string]any{}
	decode := func(key, raw string) {
		t.Helper()
		var v any
		if err := json.Unmarshal([]byte(raw), &v); err != nil {
			t.Fatal(err)
		}
		actual[key] = v
	}
	get := func(key, path string) {
		t.Helper()
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 200 {
			t.Fatal(path, w.Code, w.Body.String())
		}
		decode(key, w.Body.String())
	}
	get("config", "/api/config")
	get("empty", "/api/chats/c/messages?localOnly=1")
	m := model.Message{ID: "m1", WhatsAppID: "m1", ChatID: "c", Type: "chat", Body: "Hello", Timestamp: 42}
	if _, err := st.SaveLive(m, "C", "private"); err != nil {
		t.Fatal(err)
	}
	if _, err = st.DB.Exec("UPDATE messages SET created_at=42 WHERE id='m1'"); err != nil {
		t.Fatal(err)
	}
	get("messages", "/api/chats/c/messages?localOnly=1")
	get("chats", "/api/chats")
	states, err := st.ChatStates()
	if err != nil || len(states) != 1 {
		t.Fatal(states, err)
	}
	frames := map[string]any{
		"message":    m,
		"unread":     states[0],
		"connection": model.Status{State: "connected"},
		"reaction": model.ReactionState{
			ChatID: "c", MessageID: "m1",
			Reactions: []model.Reaction{{FromMe: true, Emoji: "👍"}},
		},
	}
	for event, data := range frames {
		w := httptest.NewRecorder()
		writeEvent(w, event, data)
		raw, ok := strings.CutPrefix(w.Body.String(), "event: "+event+"\ndata: ")
		if !ok || !strings.HasSuffix(raw, "\n\n") {
			t.Fatal(w.Body.String())
		}
		decode(event, raw)
	}
	path := "../../tests/fixtures/api-contract.json"
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var expected map[string]any
	if err = json.Unmarshal(raw, &expected); err != nil {
		t.Fatal(err)
	}
	for k, want := range expected {
		if got, ok := actual[k]; !ok || !reflect.DeepEqual(got, want) {
			t.Errorf("%s: got %#v, want %#v", k, got, want)
		}
	}
	if len(expected) != len(actual) {
		t.Error("contract fixture key count changed")
	}
}
