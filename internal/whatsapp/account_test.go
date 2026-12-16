package whatsapp

import (
	"path/filepath"
	"testing"
	"wisp/internal/store"
)

func TestAccountKeySurvivesRestart(t *testing.T) {
	path := filepath.Join(t.TempDir(), "wisp.db")
	id := func(user string) string {
		st, err := store.Open(path)
		if err != nil {
			t.Fatal(err)
		}
		defer st.Close()
		s := Service{store: st}
		key := s.accountID(user)
		if key == nil || len(*key) != 64 {
			t.Fatal("missing account")
		}
		return *key
	}
	a := id("12345")
	if a != id("12345") || a == id("67890") {
		t.Fatal("invalid account isolation")
	}
}
