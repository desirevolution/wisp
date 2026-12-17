package whatsapp

import (
	"context"
	"io/fs"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

func TestSafeExtRejectsPathCharacters(t *testing.T) {
	cases := []struct{ mime, filename, want string }{
		{"image/jpeg", "../../evil", ".jpg"},
		{"image/jpeg", "a.b#c", ".jpg"},
		{"image/jpeg", "file.", ".jpg"},
		{"image/jpeg", "file.a..........z", ".z"}, // Ext takes the last dot segment; still charset-safe
		{"image/jpeg", "photo.jpeg", ".jpeg"},
		{"image/jpeg", "PHOTO.JPEG", ".jpeg"},
		{"image/jpeg", "file.12x", ".12x"},
		{"image/jpeg", "file.html", ".html"},
		{"application/unknown", "x.bad!ext", ""},
	}
	for _, c := range cases {
		if got := safeExt(c.mime, c.filename); got != c.want {
			t.Errorf("safeExt(%q, %q) = %q, want %q", c.mime, c.filename, got, c.want)
		}
	}
}

// gatedDownload blocks Download until the test opens the gate, so a second
// EnsureMedia call can join the in-flight job before it finishes.
type gatedDownload struct {
	fakeMedia
	gate      chan struct{}
	started   chan struct{}
	downloads int
}

func (g *gatedDownload) DownloadToFile(ctx context.Context, d whatsmeow.DownloadableMessage, file whatsmeow.File) error {
	g.downloads++
	select {
	case g.started <- struct{}{}:
	default:
	}
	<-g.gate
	return g.fakeMedia.DownloadToFile(ctx, d, file)
}

func TestEnsureMediaSharesConcurrentDownload(t *testing.T) {
	s, _, d := mediaTestService(t)
	raw, err := proto.Marshal(&waE2E.Message{ImageMessage: d})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.store.SaveMediaPayload("m", raw); err != nil {
		t.Fatal(err)
	}
	gate := make(chan struct{})
	g := &gatedDownload{gate: gate, started: make(chan struct{}, 1)}
	s.mediaIO = g
	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i := 0; i < 2; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			errs[i] = s.EnsureMedia("m")
		}(i)
	}
	// The leader is parked inside Download. Give the second caller a moment to
	// join the in-flight job; then release the download.
	select {
	case <-g.started:
	case <-time.After(2 * time.Second):
		t.Fatal("download did not start")
	}
	time.Sleep(50 * time.Millisecond)
	close(gate)
	wg.Wait()
	if g.downloads != 1 {
		t.Fatalf("downloads=%d, want 1 shared download", g.downloads)
	}
	for i, err := range errs {
		if err != nil {
			t.Fatalf("EnsureMedia call %d: %v", i, err)
		}
	}
}

func TestDownloadMediaCraftedIDStaysInMediaRoot(t *testing.T) {
	s, f, d := mediaTestService(t)
	f.downloadErr = nil
	// With enough ../ segments the pre-fix join wrote outside the media root.
	// The hex-encoded filename must keep it inside.
	s.downloadMediaAttempt("../evil", "group@g.us", d, false)
	written := 0
	if err := filepath.WalkDir(s.mediaRoot, func(p string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if !entry.IsDir() {
			written++
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if written == 0 {
		t.Fatal("no media file written inside media root")
	}
	outside, _ := filepath.Glob(filepath.Join(filepath.Dir(s.mediaRoot), "evil*"))
	if len(outside) > 0 {
		t.Fatalf("path traversal: wrote %v outside media root", outside)
	}
}
