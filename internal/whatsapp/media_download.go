package whatsapp

import (
	"context"
	"encoding/hex"
	"errors"
	"io"
	"log"
	"os"
	"path/filepath"
	"time"

	"go.mau.fi/whatsmeow"

	buspkg "wisp/internal/events"
	"wisp/internal/store"
)

var errMediaTooLarge = errors.New("media exceeds MAX_MEDIA_MB")

// Leave one of the three download slots available for live or explicit requests.
func (s *Service) PrefetchMedia(id string) error {
	s.backgroundSlots <- struct{}{}
	defer func() { <-s.backgroundSlots }()
	return s.EnsureMedia(id)
}

type boundedMediaFile struct {
	whatsmeow.File
	limit int64
}

func (f boundedMediaFile) Write(p []byte) (int, error) {
	pos, err := f.Seek(0, io.SeekCurrent)
	if err != nil {
		return 0, err
	}
	if pos > f.limit-int64(len(p)) {
		return 0, errMediaTooLarge
	}
	// A transport retry can rewind after a partial response.
	if pos == 0 {
		if err = f.Truncate(0); err != nil {
			return 0, err
		}
	}
	return f.File.Write(p)
}

func (s *Service) downloadToCache(id string, dl whatsmeow.DownloadableMessage, mimeType, filename string) (string, int64, error) {
	if sized, ok := dl.(interface{ GetFileLength() uint64 }); ok && sized.GetFileLength() > uint64(s.maxMediaBytes) {
		return "", 0, errMediaTooLarge
	}
	s.mediaSlots <- struct{}{}
	defer func() { <-s.mediaSlots }()
	dir := filepath.Join(s.mediaRoot, time.Now().Format("2006/01"))
	if err := os.MkdirAll(dir, 0755); err != nil {
		return "", 0, err
	}
	f, err := os.CreateTemp(dir, ".wisp-*.part")
	if err != nil {
		return "", 0, err
	}
	defer os.Remove(f.Name())
	defer f.Close()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	// WhatsApp decrypts in place. Allow one block of padding and a 10-byte MAC.
	target := boundedMediaFile{f, s.maxMediaBytes + 16 + 10}
	if err = s.mediaTransport().DownloadToFile(ctx, dl, target); err != nil {
		return "", 0, err
	}
	info, err := f.Stat()
	if err != nil {
		return "", 0, err
	}
	if info.Size() > s.maxMediaBytes {
		return "", 0, errMediaTooLarge
	}
	if err = f.Close(); err != nil {
		return "", 0, err
	}
	// Peer-controlled IDs must never introduce path separators.
	path := filepath.Join(dir, hex.EncodeToString([]byte(id))+safeExt(mimeType, filename))
	if err = os.Rename(f.Name(), path); err != nil {
		return "", 0, err
	}
	return path, info.Size(), nil
}

func (s *Service) downloadMediaAttempt(messageID, chatID string, dl whatsmeow.DownloadableMessage, allowRetry bool) (*store.MediaRow, error) {
	mimeType, filename := mediaMeta(dl)
	path, size, err := s.downloadToCache(messageID, dl, mimeType, filename)
	if err != nil {
		log.Printf("[media] download failed message=%s: %v\n", messageID, err)
		if errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith403) ||
			errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith404) ||
			errors.Is(err, whatsmeow.ErrMediaDownloadFailedWith410) ||
			errors.Is(err, whatsmeow.ErrInvalidMediaEncSHA256) ||
			errors.Is(err, whatsmeow.ErrInvalidMediaSHA256) ||
			errors.Is(err, whatsmeow.ErrInvalidMediaHMAC) {
			if allowRetry && s.requestMediaRetry(messageID, dl) {
				return s.mediaFetchResult(messageID)
			}
		}
		if !allowRetry {
			log.Printf("[media-retry] final_failure message=%s stage=refreshed_download automatic_retry=false key_bytes=%d enc_hash_bytes=%d plain_hash_bytes=%d\n", messageID, len(dl.GetMediaKey()), len(dl.GetFileEncSHA256()), len(dl.GetFileSHA256()))
		}
		s.recordMediaFailure(messageID, err)
		s.bus.Publish(buspkg.Event{Type: "media", Data: map[string]any{"messageId": messageID, "chatId": chatID, "status": "failed"}})
		return nil, err
	}
	if filename == "" {
		filename = filepath.Base(path)
	}
	row, err := s.store.MediaReady(messageID, mimeType, filename, path, size)
	if err != nil {
		log.Printf("[media] database update failed message=%s: %v\n", messageID, err)
		s.recordMediaFailure(messageID, err)
		s.bus.Publish(buspkg.Event{Type: "media", Data: map[string]any{"messageId": messageID, "chatId": chatID, "status": "failed"}})
		return nil, err
	}
	s.bus.Publish(buspkg.Event{Type: "media", Data: map[string]any{"messageId": messageID, "chatId": chatID, "media": row}})
	return row, nil
}
func (s *Service) recordMediaFailure(id string, cause error) {
	if err := s.store.MediaFailed(id, cause); err != nil {
		log.Printf("[media] save failure message=%s: %v", id, err)
	}
}
