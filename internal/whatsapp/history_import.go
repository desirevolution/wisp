package whatsapp

import (
	"context"
	"fmt"
	"log"
	"sort"
	"strings"
	"time"

	waE2E "go.mau.fi/whatsmeow/proto/waE2E"
	waHistorySync "go.mau.fi/whatsmeow/proto/waHistorySync"
	waWeb "go.mau.fi/whatsmeow/proto/waWeb"
	"go.mau.fi/whatsmeow/types"
	"go.mau.fi/whatsmeow/types/events"
	"google.golang.org/protobuf/proto"

	"wisp/internal/model"
)

type normalizedHistoryMessage struct {
	Message model.Message
	Raw     *waE2E.Message
	Kind    string
	Wrapper string
}

func (s *Service) normalizeHistoryMessage(ctx context.Context, w *waWeb.WebMessageInfo, chatJID types.JID, canonical string) (*normalizedHistoryMessage, string) {
	if w == nil || w.GetKey() == nil {
		return nil, "missing_message_or_key"
	}
	key := w.GetKey()
	id := key.GetID()
	if id == "" {
		return nil, "missing_id"
	}

	senderRaw := key.GetParticipant()
	if senderRaw == "" {
		senderRaw = w.GetParticipant()
	}
	if senderRaw == "" && key.GetFromMe() && s.client.Store.ID != nil {
		senderRaw = s.client.Store.ID.String()
	}
	if senderRaw == "" && chatJID.Server != types.GroupServer {
		senderRaw = canonical
	}

	senderJID, _ := types.ParseJID(senderRaw)
	senderJID = s.canonicalJID(ctx, senderJID)
	sid := senderJID.String()
	var sender *string
	if sid != "" {
		sender = &sid
	}

	pushName := w.GetPushName()
	sn := s.senderDisplayName(ctx, parseSenderJID(senderRaw), pushName)
	var senderName *string
	if sn != "" {
		senderName = &sn
	}

	content, wrapper := unwrapContent(w.GetMessage())
	var m model.Message
	if !normalizeContent(&m, content) {
		return nil, fmt.Sprintf("non_visible:%s:%s", wrapper, m.Type)
	}
	ts := int64(w.GetMessageTimestamp())
	if ts == 0 {
		return nil, "missing_timestamp"
	}

	m.ID, m.WhatsAppID, m.ChatID = id, id, canonical
	m.SenderID, m.SenderName, m.Timestamp = sender, senderName, ts
	m.MentionJIDs = messageMentionJIDs(content)
	if key.GetFromMe() {
		m.FromMe = 1
	}
	if err := s.addContext(ctx, &m, w.GetMessage(), chatJID.String(), senderRaw); err != nil {
		return nil, "invalid_payload"
	}
	m.HistoryRaw, _ = proto.Marshal(w)
	return &normalizedHistoryMessage{Message: m, Raw: w.GetMessage(), Kind: m.Type, Wrapper: wrapper}, ""
}

func (s *Service) historyChatJID(conv *waHistorySync.Conversation) types.JID {
	id := conv.GetID()
	if conv.GetPnJID() != "" {
		id = conv.GetPnJID()
	}
	jid, err := types.ParseJID(id)
	if err != nil {
		return types.JID{}
	}
	return s.canonicalJID(context.Background(), jid)
}

func (s *Service) importConversation(conv *waHistorySync.Conversation, onDemand bool) int {
	rawID := conv.GetID()
	if shouldIgnoreHistoryChat(rawID) {
		return -1
	}
	chatJID := s.historyChatJID(conv)
	if chatJID.IsEmpty() {
		return 0
	}
	canonical := chatJID.String()
	name := conv.GetDisplayName()
	if name == "" {
		name = conv.GetName()
	}
	if name == "" && chatJID.Server != types.GroupServer {
		name = s.contactName(context.Background(), chatJID, "")
	}
	if chatJID.Server == types.GroupServer {
		if name == "" {
			name = s.groupName(context.Background(), chatJID, "")
		}
		if name != "" {
			s.groupMu.Lock()
			s.groupNames[chatJID.String()] = name
			s.groupMu.Unlock()
		}
	}
	chatType := "private"
	if chatJID.Server == types.GroupServer {
		chatType = "group"
	}
	// Make conversation aliases available before normalizing any participant.
	s.recordChatAliases(rawID, canonical, conv, chatJID)
	msgs := append([]*waHistorySync.HistorySyncMsg(nil), conv.GetMessages()...)
	sort.Slice(msgs, func(i, j int) bool {
		return msgs[i].GetMessage().GetMessageTimestamp() > msgs[j].GetMessage().GetMessageTimestamp()
	})
	if !onDemand && len(msgs) > s.initialMessagesPerChat {
		msgs = msgs[:s.initialMessagesPerChat]
	}
	imported := 0
	for _, hm := range msgs {
		w := hm.GetMessage()
		if w == nil || w.GetKey() == nil {
			continue
		}
		key := w.GetKey()
		actorRaw := key.GetParticipant()
		if actorRaw == "" {
			actorRaw = w.GetParticipant()
		}
		actor, _ := types.ParseJID(actorRaw)
		if actor.IsEmpty() && key.GetFromMe() {
			actor = s.selfJID(context.Background())
		}
		if actor.IsEmpty() && chatJID.Server != types.GroupServer {
			actor = chatJID
		}
		if s.onEdit(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: chatJID, Sender: actor, IsFromMe: key.GetFromMe(), IsGroup: chatJID.Server == types.GroupServer}, Timestamp: time.Unix(int64(w.GetMessageTimestamp()), 0)}, Message: w.GetMessage()}) {
			continue
		}
		id := key.GetID()
		if id == "" {
			continue
		}
		if w.GetMessageStubType() == waWeb.WebMessageInfo_REVOKE || w.GetMessageStubType() == waWeb.WebMessageInfo_ADMIN_REVOKE {
			s.onDeletion(&waE2E.Message{ProtocolMessage: &waE2E.ProtocolMessage{Type: waE2E.ProtocolMessage_REVOKE.Enum(), Key: key}}, chatJID, time.Unix(int64(w.GetMessageTimestamp()), 0))
			continue
		}
		if s.onDeletion(w.GetMessage(), chatJID, time.Unix(int64(w.GetMessageTimestamp()), 0)) {
			continue
		}
		content, _ := unwrapContent(w.GetMessage())
		if content.GetReactionMessage() != nil || content.GetEncReactionMessage() != nil {
			actorRaw := key.GetParticipant()
			if actorRaw == "" {
				actorRaw = w.GetParticipant()
			}
			actor, _ := types.ParseJID(actorRaw)
			if actor.IsEmpty() && chatJID.Server != types.GroupServer {
				actor = chatJID
			}
			s.onReaction(&events.Message{Info: types.MessageInfo{MessageSource: types.MessageSource{Chat: chatJID, Sender: actor, IsFromMe: key.GetFromMe(), IsGroup: chatJID.Server == types.GroupServer}, ID: key.GetID(), Timestamp: time.Unix(int64(w.GetMessageTimestamp()), 0), PushName: w.GetPushName()}, Message: content, RawMessage: w.GetMessage(), SourceWebMsg: w})
			continue
		}
		norm, _ := s.normalizeHistoryMessage(context.Background(), w, chatJID, canonical)
		if norm == nil {
			continue
		}
		m := norm.Message
		if added, err := s.store.Save(m, name, chatType); err == nil {
			if added {
				imported++
				// An edit can arrive before its original or deletion placeholder.
				s.publishEdit(context.Background(), m.ChatID, m.ID)
			}
			// A replay may still carry new reactions or refreshed media keys.
			s.importReactions(context.Background(), m.ChatID, m.ID, w)
			if m.HasMedia != 0 {
				raw, marshalErr := proto.Marshal(norm.Raw)
				if marshalErr != nil {
					log.Printf("[history-media] descriptor marshal failed message=%s chat=%s type=%s: %v\n", m.ID, canonical, norm.Kind, marshalErr)
				} else if err := s.store.SaveMediaPayload(m.ID, raw); err != nil {
					log.Printf("[history-media] descriptor store failed message=%s chat=%s type=%s bytes=%d: %v\n", m.ID, canonical, norm.Kind, len(raw), err)
				}
			}
		} else {
			log.Printf("[wisp] history save failed message=%s chat=%s: %v\n", m.ID, canonical, err)
		}
	}
	s.recordChatAliases(rawID, canonical, conv, chatJID)
	// Paging anchors come from the concrete API beforeId/beforeTs boundary.
	// Bootstrap and ON_DEMAND imports never move an independent cursor.
	if onDemand {
		// Values 0, 2 and 3 do not establish that the primary has no more messages.
		exhausted := conv.GetEndOfHistoryTransferType() == waHistorySync.Conversation_COMPLETE_AND_NO_MORE_MESSAGE_REMAIN_ON_PRIMARY
		if err := s.store.SetHistoryExhausted(canonical, exhausted); err != nil {
			log.Printf("[history] event=save_boundary_failed exhausted=%t error=%q", exhausted, err)
		}
	}
	return imported
}
func shouldIgnoreHistoryChat(id string) bool {
	id = strings.ToLower(strings.TrimSpace(id))
	if id == "" || id == "status@broadcast" {
		return true
	}
	// Wisp mirrors user/group conversations. WhatsApp status, broadcast lists and
	// channels/newsletters are not useful chat-list entries for this app.
	return strings.HasSuffix(id, "@broadcast") || strings.HasSuffix(id, "@newsletter")
}

// recordChatAliases stores the raw history-sync chat id, LID/PN variants and
// the canonical id itself so later lookups resolve to the same chat row.
func (s *Service) recordChatAliases(rawID, canonical string, conv *waHistorySync.Conversation, chatJID types.JID) {
	rawJID, _ := types.ParseJID(rawID)
	_ = s.store.AddAlias(rawID, canonical, jidKind(rawJID))
	if conv.GetLidJID() != "" {
		_ = s.store.AddAlias(conv.GetLidJID(), canonical, "lid")
	}
	if conv.GetPnJID() != "" {
		_ = s.store.AddAlias(conv.GetPnJID(), canonical, "pn")
	}
	_ = s.store.AddAlias(canonical, canonical, jidKind(chatJID))
}
