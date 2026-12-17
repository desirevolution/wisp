package httpapi

import (
	"fmt"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"wisp/internal/model"
)

func TestPrefetchOverflowDefersOnlyNewMedia(t *testing.T) {
	s := &Server{mediaQueued: make(map[string]struct{})}
	for i := 0; i < maxMediaPrefetch; i++ {
		s.mediaQueued[fmt.Sprint(i)] = struct{}{}
	}
	if s.queueVisibleMedia("overflow", "image", "pending") {
		t.Fatal("expected browser fallback")
	}
	if !s.queueVisibleMedia("1", "image", "pending") {
		t.Fatal("duplicate should use existing job")
	}
	if len(s.mediaQueued) != maxMediaPrefetch {
		t.Fatal("queue grew")
	}
}

func TestMissingCachedFileUsesLazyFetch(t *testing.T) {
	st, h := newTestHandler(t)
	if _, err := st.Save(model.Message{ID: "m1", WhatsAppID: "m1", ChatID: "c", Type: "image", HasMedia: 1, Timestamp: 1}, "C", "private"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.MediaReady("m1", "image/jpeg", "missing.jpg", filepath.Join(t.TempDir(), "missing.jpg"), 9); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRecorder()
	h.ServeHTTP(r, httptest.NewRequest("GET", "/api/media/m1", nil))
	// No WhatsApp metadata in this fixture. A repair attempt must reach the descriptor lookup.
	if r.Code != 409 || !strings.Contains(r.Body.String(), "media metadata is unavailable") {
		t.Fatal(r.Code, r.Body.String())
	}
}
