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
	st.SetHistoryExhausted("c", true)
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
