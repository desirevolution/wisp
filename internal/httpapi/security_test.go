package httpapi

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"wisp/internal/events"
	"wisp/internal/model"
	"wisp/internal/store"
	"wisp/internal/whatsapp"
)

func newTestHandler(t testing.TB) (*store.Store, http.Handler) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	bus := events.New()
	wa := whatsapp.New(st, bus, whatsapp.Options{})
	return st, New(st, wa, bus, nil, nil, nil, "").Handler()
}

// Media content types are peer-controlled, so every media response must carry
// the sandbox policy that keeps contact-supplied SVG/HTML from executing.
func TestMediaResponseIsSandboxed(t *testing.T) {
	st, handler := newTestHandler(t)
	file := filepath.Join(t.TempDir(), "evil.svg")
	if err := os.WriteFile(file, []byte("<svg xmlns='http://www.w3.org/2000/svg'/>"), 0o644); err != nil {
		t.Fatal(err)
	}
	if _, err := st.Save(model.Message{ID: "m1", WhatsAppID: "m1", ChatID: "c", Type: "image", HasMedia: 1, Timestamp: 1}, "C", "private"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.MediaReady("m1", "image/svg+xml", "evil.svg", file, 44); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRecorder()
	handler.ServeHTTP(r, httptest.NewRequest("GET", "/api/media/m1", nil))
	if r.Code != 200 {
		t.Fatal(r.Code, r.Body.String())
	}
	if got := r.Header().Get("Content-Security-Policy"); got != "sandbox" {
		t.Fatal("missing sandbox policy:", got)
	}
	if r.Header().Get("X-Content-Type-Options") != "nosniff" {
		t.Fatal("missing nosniff")
	}
}

func TestCrossSiteWriteRejected(t *testing.T) {
	_, handler := newTestHandler(t)
	var r *httptest.ResponseRecorder
	post := func(header, value string) *httptest.ResponseRecorder {
		r = httptest.NewRecorder()
		req := httptest.NewRequest("POST", "/api/config", strings.NewReader(`{}`))
		if header != "" {
			req.Header.Set(header, value)
		}
		handler.ServeHTTP(r, req)
		return r
	}
	if r := post("Origin", "https://evil.com"); r.Code != http.StatusForbidden {
		t.Fatal("cross-site origin allowed:", r.Code)
	}
	if r := post("Sec-Fetch-Site", "cross-site"); r.Code != http.StatusForbidden {
		t.Fatal("cross-site fetch allowed:", r.Code)
	}
	for _, pair := range [][2]string{{"Origin", "http://example.com"}, {"Sec-Fetch-Site", "same-origin"}} {
		if r := post(pair[0], pair[1]); r.Code == http.StatusForbidden {
			t.Fatal("same-origin request rejected:", pair[0], r.Code)
		}
	}
	// A proxy that rewrites Host must forward the original one; the browser
	// itself is authoritative for same-origin when it sends fetch metadata.
	r = httptest.NewRecorder()
	req := httptest.NewRequest("POST", "/api/config", strings.NewReader(`{}`))
	req.Header.Set("Origin", "https://wisp.example.com")
	req.Header.Set("X-Forwarded-Host", "wisp.example.com")
	handler.ServeHTTP(r, req)
	if r.Code == http.StatusForbidden {
		t.Fatal("proxied same-origin request rejected:", r.Code)
	}
	r = httptest.NewRecorder()
	req = httptest.NewRequest("POST", "/api/config", strings.NewReader(`{}`))
	req.Header.Set("Sec-Fetch-Site", "same-origin")
	req.Header.Set("Origin", "https://wisp.example.com")
	handler.ServeHTTP(r, req)
	if r.Code == http.StatusForbidden {
		t.Fatal("same-origin fetch rejected despite fetch metadata:", r.Code)
	}
	// Tools without browser headers (curl, native clients) stay allowed.
	if r := post("", ""); r.Code == http.StatusForbidden {
		t.Fatal("headerless request rejected:", r.Code)
	}
}
