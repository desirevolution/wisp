package whatsapp

import (
	"context"
	"fmt"
	"strings"
	"time"

	waE2E "go.mau.fi/whatsmeow/proto/waE2E"
	"go.mau.fi/whatsmeow/types"
	"google.golang.org/protobuf/proto"

	"wisp/internal/model"
)

func (s *Service) SendText(ctx context.Context, chat, text, replyTo string, clientIDs ...string) (string, error) {
	if s.store.ConfigBool("mirrorOnly", false) {
		return "", fmt.Errorf("%w: mirror-only mode", ErrInvalidAction)
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return "", fmt.Errorf("message is empty")
	}
	if len([]rune(text)) > 4000 {
		return "", fmt.Errorf("message is too long")
	}
	id, already, release, err := s.beginOutgoing(ctx, chat, text, "chat", replyTo, clientIDs)
	if err != nil {
		return "", err
	}
	defer release()
	if already {
		return id, nil
	}
	if s.transport() == nil || !s.transport().IsConnected() || !s.transport().IsLoggedIn() {
		return "", fmt.Errorf("whatsapp is not connected")
	}
	chat = s.store.ResolveChat(chat)
	jid, err := types.ParseJID(chat)
	if err != nil {
		return "", fmt.Errorf("invalid chat: %w", err)
	}
	outgoing := &waE2E.Message{Conversation: proto.String(text)}
	if replyTo != "" {
		target, originalChat, sender, e := s.actionTarget(ctx, chat, replyTo)
		if e != nil {
			return "", e
		}
		var original waE2E.Message
		quotedRaw := target.Raw
		if len(target.CurrentRaw) > 0 {
			quotedRaw = target.CurrentRaw
		}
		if len(quotedRaw) == 0 || proto.Unmarshal(quotedRaw, &original) != nil {
			return "", fmt.Errorf("%w: original content is not available", ErrInvalidAction)
		}
		content, _ := unwrapContent(&original)
		outgoing = &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{Text: proto.String(text), ContextInfo: &waE2E.ContextInfo{StanzaID: proto.String(target.WhatsAppID), Participant: proto.String(sender.ToNonAD().String()), RemoteJID: proto.String(originalChat.String()), QuotedMessage: content}}}
		jid = originalChat
	}
	resp, err := s.transport().SendMessage(ctx, jid, outgoing, outgoingExtra(id)...)
	if err != nil {
		return "", err
	}
	// Some WhatsApp paths (notably send-to-self) don't echo a normal Message
	// event back to this linked device. Persist the acknowledged send immediately.
	// Save() is idempotent on the WhatsApp message ID, so a later echo is deduped.
	chatName := s.contactName(ctx, jid, "")
	chatType := "private"
	if jid.Server == types.GroupServer {
		chatType = "group"
		chatName = s.groupName(ctx, jid, chatName)
	}
	self := ""
	if s.client.Store.ID != nil {
		self = s.canonicalJID(ctx, *s.client.Store.ID).String()
	}
	var sender *string
	if self != "" {
		sender = &self
	}
	ts := resp.Timestamp.Unix()
	if ts == 0 {
		ts = time.Now().Unix()
	}
	m := model.Message{ID: string(resp.ID), WhatsAppID: string(resp.ID), ChatID: chat, SenderID: sender, FromMe: 1, Type: "chat", Body: text, Timestamp: ts}
	if err := s.addContext(ctx, &m, outgoing, jid.String(), self); err != nil {
		return string(resp.ID), nil
	}
	inserted, err := s.store.Save(m, chatName, chatType)
	if err != nil {
		return string(resp.ID), nil
	}
	if inserted {
		m.Body = s.mentionBody(ctx, m.ChatID, m.Body, m.MentionJIDs, true)
		s.publishLiveMessage(m)
	}
	return string(resp.ID), nil
}
