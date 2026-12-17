package whatsapp

import (
	"fmt"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	waE2E "go.mau.fi/whatsmeow/proto/waE2E"
	"google.golang.org/protobuf/proto"
)

func downloadable(m *waE2E.Message) whatsmeow.DownloadableMessage {
	m, _ = unwrapContent(m)
	if m == nil {
		return nil
	}
	if x := m.GetImageMessage(); x != nil {
		return x
	}
	if x := m.GetVideoMessage(); x != nil {
		return x
	}
	if x := m.GetAudioMessage(); x != nil {
		return x
	}
	if x := m.GetDocumentMessage(); x != nil {
		return x
	}
	if x := m.GetStickerMessage(); x != nil {
		return x
	}
	return nil
}

type recentMedia struct {
	message whatsmeow.DownloadableMessage
	expiry  *time.Timer
}

func (s *Service) rememberMedia(id string, dl whatsmeow.DownloadableMessage) {
	s.mediaMu.Lock()
	defer s.mediaMu.Unlock()
	if old := s.mediaRecent[id].expiry; old != nil {
		old.Stop()
	}
	var expiry *time.Timer
	expiry = time.AfterFunc(15*time.Minute, func() {
		s.mediaMu.Lock()
		defer s.mediaMu.Unlock()
		// Stop does not wait for a callback that was already running.
		if s.mediaRecent[id].expiry == expiry {
			delete(s.mediaRecent, id)
		}
	})
	s.mediaRecent[id] = recentMedia{message: dl, expiry: expiry}
}

// safeExtPattern keeps the peer-supplied filename extension to a plain suffix.
var safeExtPattern = regexp.MustCompile(`^\.[a-z0-9]{1,9}$`)

func safeExt(mimeType, filename string) string {
	if ext := strings.ToLower(filepath.Ext(filename)); safeExtPattern.MatchString(ext) {
		return ext
	}
	switch strings.ToLower(mimeType) {
	case "image/jpeg":
		return ".jpg"
	case "image/png":
		return ".png"
	case "image/webp":
		return ".webp"
	case "image/gif":
		return ".gif"
	case "video/mp4":
		return ".mp4"
	case "audio/ogg":
		return ".ogg"
	case "audio/mpeg":
		return ".mp3"
	case "application/pdf":
		return ".pdf"
	}
	return ""
}
func mediaMeta(m whatsmeow.DownloadableMessage) (string, string) {
	switch x := m.(type) {
	case *waE2E.ImageMessage:
		return x.GetMimetype(), ""
	case *waE2E.VideoMessage:
		return x.GetMimetype(), ""
	case *waE2E.AudioMessage:
		return x.GetMimetype(), ""
	case *waE2E.DocumentMessage:
		return x.GetMimetype(), x.GetFileName()
	case *waE2E.StickerMessage:
		return x.GetMimetype(), ""
	}
	return "application/octet-stream", ""
}
func mediaKey(dl whatsmeow.DownloadableMessage) []byte {
	switch m := dl.(type) {
	case *waE2E.ImageMessage:
		return m.GetMediaKey()
	case *waE2E.VideoMessage:
		return m.GetMediaKey()
	case *waE2E.AudioMessage:
		return m.GetMediaKey()
	case *waE2E.DocumentMessage:
		return m.GetMediaKey()
	case *waE2E.StickerMessage:
		return m.GetMediaKey()
	default:
		return nil
	}
}
func mediaDirectPath(dl whatsmeow.DownloadableMessage) string {
	switch m := dl.(type) {
	case *waE2E.ImageMessage:
		return m.GetDirectPath()
	case *waE2E.VideoMessage:
		return m.GetDirectPath()
	case *waE2E.AudioMessage:
		return m.GetDirectPath()
	case *waE2E.DocumentMessage:
		return m.GetDirectPath()
	case *waE2E.StickerMessage:
		return m.GetDirectPath()
	default:
		return ""
	}
}

func setDirectPath(dl whatsmeow.DownloadableMessage, path string) bool {
	switch m := dl.(type) {
	case *waE2E.ImageMessage:
		m.DirectPath = proto.String(path)
	case *waE2E.VideoMessage:
		m.DirectPath = proto.String(path)
	case *waE2E.AudioMessage:
		m.DirectPath = proto.String(path)
	case *waE2E.DocumentMessage:
		m.DirectPath = proto.String(path)
	case *waE2E.StickerMessage:
		m.DirectPath = proto.String(path)
	default:
		return false
	}
	return true
}
func downloadableToMessage(dl whatsmeow.DownloadableMessage) *waE2E.Message {
	switch m := dl.(type) {
	case *waE2E.ImageMessage:
		return &waE2E.Message{ImageMessage: m}
	case *waE2E.VideoMessage:
		return &waE2E.Message{VideoMessage: m}
	case *waE2E.AudioMessage:
		return &waE2E.Message{AudioMessage: m}
	case *waE2E.DocumentMessage:
		return &waE2E.Message{DocumentMessage: m}
	case *waE2E.StickerMessage:
		return &waE2E.Message{StickerMessage: m}
	default:
		return nil
	}
}

func (s *Service) mediaDownloadable(messageID string) (whatsmeow.DownloadableMessage, error) {
	s.mediaMu.Lock()
	dl := s.mediaRecent[messageID].message
	s.mediaMu.Unlock()
	if dl != nil {
		return dl, nil
	}

	raw, err := s.store.MediaPayload(messageID)
	if err == nil && len(raw) > 0 {
		msg := &waE2E.Message{}
		if err = proto.Unmarshal(raw, msg); err == nil {
			dl = downloadable(msg)
			if dl != nil {
				s.rememberMedia(messageID, dl)
				return dl, nil
			}
		}
	}
	return nil, fmt.Errorf("media metadata is unavailable; reload older history to make it fetchable")
}
