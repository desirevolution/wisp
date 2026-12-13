package store

import (
	"path/filepath"
	"testing"
	"time"
)

// The first refresh must restart the 30 s window, so a fast monitoring poll
// cannot run quick_check on every request against the single connection.
func TestHealthRefreshRestartsWindow(t *testing.T) {
	s, err := Open(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if err := s.Health(); err != nil {
		t.Fatal(err)
	}
	s.healthMu.Lock()
	s.healthAt = time.Now().Add(-31 * time.Second)
	s.healthMu.Unlock()
	if err := s.Health(); err != nil {
		t.Fatal(err)
	}
	s.healthMu.Lock()
	fresh := time.Since(s.healthAt) < 5*time.Second
	s.healthMu.Unlock()
	if !fresh {
		t.Fatal("background refresh did not restart the health window")
	}
}
