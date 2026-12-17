package whatsapp

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"testing"
	"time"

	"go.mau.fi/whatsmeow"
	"google.golang.org/protobuf/proto"
)

type cacheTransport struct {
	fakeMedia
	size    int
	started chan struct{}
	release chan struct{}
}

func (f *cacheTransport) DownloadToFile(ctx context.Context, _ whatsmeow.DownloadableMessage, file whatsmeow.File) error {
	if f.started != nil {
		f.started <- struct{}{}
		select {
		case <-f.release:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
	_, err := file.Write(make([]byte, f.size))
	return err
}
func TestCacheLimits(t *testing.T) {
	s, f, d := mediaTestService(t)
	s.maxMediaBytes = 8
	d.FileLength = proto.Uint64(9)
	get := func() (string, int64, error) { return s.downloadToCache("m", d, "image/jpeg", "") }
	if _, _, err := get(); !errors.Is(err, errMediaTooLarge) || f.downloads != 0 {
		t.Fatal(err, f.downloads)
	}
	d.FileLength = nil
	for _, n := range []int{35, 9} {
		s.mediaIO = &cacheTransport{size: n}
		if _, _, err := get(); !errors.Is(err, errMediaTooLarge) {
			t.Fatal(err)
		}
		d.FileLength = proto.Uint64(1)
	}
	if files, _ := filepath.Glob(filepath.Join(s.mediaRoot, "*", "*", "*")); len(files) != 0 {
		t.Fatal(files)
	}
	d.FileLength = proto.Uint64(8)
	s.mediaIO = &cacheTransport{size: 8}
	path, size, err := get()
	if err != nil || size != 8 {
		t.Fatal(err, size)
	}
	if _, err = os.Stat(path); err != nil {
		t.Fatal(err)
	}
}
func TestCacheConcurrency(t *testing.T) {
	s, _, d := mediaTestService(t)
	f := &cacheTransport{started: make(chan struct{}, 4), release: make(chan struct{}, 4)}
	s.mediaIO = f
	done := make(chan error, 4)
	defer close(f.release)
	for i := 0; i < 4; i++ {
		go func() { _, _, err := s.downloadToCache(fmt.Sprint(i), d, "image/jpeg", ""); done <- err }()
	}
	for range 3 {
		select {
		case <-f.started:
		case <-time.After(time.Second):
			t.Fatal("missing download")
		}
	}
	select {
	case <-f.started:
		t.Fatal("fourth download started early")
	case <-time.After(30 * time.Millisecond):
	}
	for range 4 {
		f.release <- struct{}{}
	}
	for range 4 {
		if err := <-done; err != nil {
			t.Fatal(err)
		}
	}
}
