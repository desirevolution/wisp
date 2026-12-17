package pushsvc

import (
	"path/filepath"
	"testing"
	"wisp/internal/model"
	"wisp/internal/store"
)

func BenchmarkNoSubscriptions(b *testing.B) {
	st, err := store.Open(filepath.Join(b.TempDir(), "push.db"))
	if err != nil {
		b.Fatal(err)
	}
	defer st.Close()
	s := Service{st: st}
	m := model.Message{ID: "one", ChatID: "chat", Type: "chat", Body: "Example"}
	for b.Loop() {
		s.notify(m)
	}
}
