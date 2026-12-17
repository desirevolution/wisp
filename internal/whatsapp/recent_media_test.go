package whatsapp

import (
	"testing"
	"testing/synctest"
	"time"

	waE2E "go.mau.fi/whatsmeow/proto/waE2E"
)

func TestMediaRefreshGetsFullLifetime(t *testing.T) {
	synctest.Test(t, func(t *testing.T) {
		s := &Service{mediaRecent: make(map[string]recentMedia)}
		s.rememberMedia("m", &waE2E.ImageMessage{})
		time.Sleep(10 * time.Minute)
		replacement := &waE2E.ImageMessage{}
		s.rememberMedia("m", replacement)
		time.Sleep(6 * time.Minute)
		synctest.Wait()
		s.mediaMu.Lock()
		current := s.mediaRecent["m"].message
		s.mediaMu.Unlock()
		if current != replacement {
			t.Fatal("old expiry removed replacement")
		}
		time.Sleep(10 * time.Minute)
		synctest.Wait()
		s.mediaMu.Lock()
		defer s.mediaMu.Unlock()
		if len(s.mediaRecent) != 0 {
			t.Fatal("expired media retained")
		}
	})
}
