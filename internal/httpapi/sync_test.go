package httpapi

import (
	"context"
	"net/http/httptest"
	"strings"
	"testing"
	"wisp/internal/model"
)

func TestPageAvailability(t *testing.T) {
	st, h := newTestHandler(t)
	if _, err := st.Save(model.Message{ID: "first", WhatsAppID: "first", ChatID: "c", Timestamp: 1}, "Chat", "private"); err != nil {
		t.Fatal(err)
	}
	check := func(query string, code int) string {
		t.Helper()
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", "/api/chats/c/messages?"+query, nil))
		if w.Code != code {
			t.Fatalf("%s returned %d %s", query, w.Code, w.Body)
		}
		return w.Body.String()
	}
	if !strings.Contains(check("beforeTs=2&beforeId=second", 200), "first") {
		t.Fatal("lost partial page")
	}
	cursor := "beforeTs=1&beforeId=first"
	check(cursor+"&localOnly=1", 200)
	check(cursor, 503)
	if err := st.SetHistoryExhausted("c", true); err != nil {
		t.Fatal(err)
	}
	check(cursor, 200)
	w := httptest.NewRecorder()
	historyFailure(w, context.DeadlineExceeded)
	if w.Code != 504 {
		t.Fatal(w.Code)
	}
}
func TestUnknownAccountCannotSend(t *testing.T) {
	_, h := newTestHandler(t)
	r := httptest.NewRequest("POST", "/api/chats/c/send", strings.NewReader(`{"text":"pending"}`))
	r.Header.Set("X-Wisp-Account", "previous")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, r)
	if w.Code != 409 {
		t.Fatal(w.Code, w.Body)
	}
}

func TestPageDatabaseFailure(t *testing.T) {
	st, h := newTestHandler(t)
	if _, err := st.Save(model.Message{ID: "m", WhatsAppID: "m", ChatID: "c", Type: "chat", Body: "hello", Timestamp: 1}, "Chat", "private"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.DB.Exec("DROP TABLE reaction_versions"); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/api/chats/c/messages?localOnly=1", "/api/chats/c/messages/m/context", "/api/search?q=hello"} {
		w := httptest.NewRecorder()
		h.ServeHTTP(w, httptest.NewRequest("GET", path, nil))
		if w.Code != 500 || !strings.Contains(w.Body.String(), "Could not load message context") {
			t.Fatalf("%s: %d %s", path, w.Code, w.Body)
		}
	}
}
