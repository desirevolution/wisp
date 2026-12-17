package whatsapp

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	waE2E "go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	buspkg "wisp/internal/events"
	"wisp/internal/model"
)

func (s *Service) onMessage(e *events.Message) {
	i := e.Info
	if i.Chat.String() == "status@broadcast" {
		return
	}
	if s.onEdit(e) {
		return
	}
	if s.onDeletion(e.Message, i.Chat, i.Timestamp) {
		return
	}
	if s.onReaction(e) {
		return
	}
	ctx := context.Background()
	originalChat := i.Chat
	chat := s.canonicalJID(ctx, originalChat)
	senderJID := s.canonicalJID(ctx, i.Sender)
	var m model.Message
	if !normalizeContent(&m, e.Message) {
		return
	}
	sid := senderJID.String()
	var sender *string
	if sid != "" {
		sender = &sid
	}
	sn := s.senderDisplayName(ctx, i.Sender, i.PushName)
	var senderName *string
	if sn != "" {
		senderName = &sn
	}
	m.ID, m.WhatsAppID, m.ChatID = i.ID, i.ID, chat.String()
	m.SenderID, m.SenderName, m.Timestamp = sender, senderName, i.Timestamp.Unix()
	m.MentionJIDs = messageMentionJIDs(e.Message)
	if i.IsFromMe {
		m.FromMe = 1
	}
	chatType := "private"
	if i.IsGroup {
		chatType = "group"
	}
	chatName := ""
	if i.IsGroup {
		chatName = s.cachedGroupName(chat)
		if chatName == "" {
			// GetGroupInfo takes up to 5 s; never stall the event pump for it.
			go s.warmGroupName(chat)
		}
	} else {
		chatName = s.contactName(ctx, chat, sn)
	}
	raw := e.RawMessage
	if raw == nil {
		raw = e.Message
	}
	if err := s.addContext(ctx, &m, raw, i.Chat.String(), i.Sender.ToNonAD().String()); err != nil {
		log.Printf("[context] encode: %v\n", err)
		return
	}
	m.OriginalInfo, _ = json.Marshal(e.Info)
	if e.SourceWebMsg != nil {
		m.HistoryRaw, _ = proto.Marshal(e.SourceWebMsg)
	}
	inserted, err := s.store.SaveLive(m, chatName, chatType)
	if err != nil {
		log.Printf("[wisp] save message: %v", err)
		return
	}
	if !inserted {
		// WhatsApp may redeliver an event with the same message ID. The database
		// already contains it, so do not repeat SSE, push or MQTT side effects.
		return
	}
	var mediaDownload whatsmeow.DownloadableMessage
	if m.HasMedia != 0 {
		raw, err := proto.Marshal(e.Message)
		if err == nil {
			err = s.store.SaveMediaPayload(m.ID, raw)
		}
		if err != nil {
			log.Printf("[media] save descriptor message=%s: %v", m.ID, err)
		}
		if dl := downloadable(e.Message); dl != nil {
			s.rememberMedia(m.ID, dl)
			mediaDownload = dl
		} else {
			log.Printf("[media] metadata unavailable message=%s\n", m.ID)
			err := fmt.Errorf("media metadata unavailable")
			s.recordMediaFailure(m.ID, err)
		}
	}
	_ = s.store.AddAlias(originalChat.String(), chat.String(), jidKind(originalChat))
	_ = s.store.AddAlias(chat.String(), chat.String(), jidKind(chat))
	s.mu.Lock()
	s.lastMessage = time.Now()
	s.mu.Unlock()

	// Publish the message before starting its media download. A fast local/CDN
	// download can otherwise emit the "media ready" event before the frontend
	// has inserted the corresponding message. The frontend then discards that
	// unmatched media event and leaves the just-arrived message at "loading".
	if err := s.store.DecorateEdit(&m); err != nil {
		log.Printf("[edit] decorate: %v\n", err)
	}
	s.decorateEditHistory(ctx, m.ChatID, m.EditHistory)
	m.Body = s.mentionBody(ctx, m.ChatID, m.Body, m.MentionJIDs, true)
	if state, err := s.store.ReactionState(ctx, m.ChatID, m.ID); err == nil {
		m.Reactions = state.Reactions
		m.ReactionVersion = state.Version
	}
	s.store.DecorateDeletion(&m)
	if m.Deleted {
		s.bus.Publish(buspkg.Event{Type: "deletion", Data: map[string]any{"chat_id": m.ChatID, "message_id": m.ID}})
	} else {
		s.publishLiveMessage(m)
	}
	if mediaDownload != nil {
		s.queueMedia(m.ID)
	}
}

func unwrapContent(m *waE2E.Message) (*waE2E.Message, string) {
	if m == nil {
		return nil, "nil"
	}
	seen := map[*waE2E.Message]bool{}
	path := []string{}
	for m != nil && !seen[m] {
		seen[m] = true
		switch {
		case m.GetDeviceSentMessage() != nil && m.GetDeviceSentMessage().GetMessage() != nil:
			path = append(path, "device_sent")
			m = m.GetDeviceSentMessage().GetMessage()
		case m.GetEphemeralMessage() != nil && m.GetEphemeralMessage().GetMessage() != nil:
			path = append(path, "ephemeral")
			m = m.GetEphemeralMessage().GetMessage()
		case m.GetViewOnceMessage() != nil && m.GetViewOnceMessage().GetMessage() != nil:
			path = append(path, "view_once")
			m = m.GetViewOnceMessage().GetMessage()
		case m.GetViewOnceMessageV2() != nil && m.GetViewOnceMessageV2().GetMessage() != nil:
			path = append(path, "view_once_v2")
			m = m.GetViewOnceMessageV2().GetMessage()
		case m.GetDocumentWithCaptionMessage() != nil && m.GetDocumentWithCaptionMessage().GetMessage() != nil:
			path = append(path, "document_with_caption")
			m = m.GetDocumentWithCaptionMessage().GetMessage()
		case m.GetEditedMessage() != nil && m.GetEditedMessage().GetMessage() != nil:
			path = append(path, "edited")
			m = m.GetEditedMessage().GetMessage()
		default:
			if len(path) == 0 {
				return m, "direct"
			}
			return m, strings.Join(path, ">")
		}
	}
	return m, strings.Join(path, ">")
}

func summary(m *waE2E.Message) (string, string, int) {
	m, _ = unwrapContent(m)
	if m == nil {
		return "other", "", 0
	}
	switch {
	case m.GetConversation() != "":
		return "chat", m.GetConversation(), 0
	case m.GetExtendedTextMessage() != nil:
		return "chat", m.GetExtendedTextMessage().GetText(), 0
	case m.GetImageMessage() != nil:
		return "image", m.GetImageMessage().GetCaption(), 1
	case m.GetVideoMessage() != nil:
		return "video", m.GetVideoMessage().GetCaption(), 1
	case m.GetAudioMessage() != nil:
		if m.GetAudioMessage().GetPTT() {
			return "ptt", "", 1
		}
		return "audio", "", 1
	case m.GetDocumentMessage() != nil:
		if caption := m.GetDocumentMessage().GetCaption(); caption != "" {
			return "document", caption, 1
		}
		return "document", m.GetDocumentMessage().GetFileName(), 1
	case m.GetStickerMessage() != nil:
		return "sticker", "", 1
	}
	return "other", "", 0
}

// isVisibleMessage is the timeline boundary. WhatsApp also transports protocol,
// sync and control messages through message-shaped events. Those must never
// become empty chat bubbles. Unknown messages are kept out of the timeline
// until they have an explicit normalizer.
func isVisibleMessage(kind, body string, media int) bool {
	if media != 0 {
		return true
	}
	return kind == "chat" && strings.TrimSpace(body) != ""
}
