package whatsapp

import (
	"context"
	"fmt"
	"go.mau.fi/whatsmeow/types"
	"log"
	"sort"
	"strings"
	"time"
	buspkg "wisp/internal/events"
	"wisp/internal/model"
)

// Internal message events keep the UI in sync even when notifications are muted.
// Snapshot the mute decision: queued consumers must not replay a muted message
// merely because its deadline expires before their worker handles it.
func (s *Service) publishLiveMessage(m model.Message) {
	p, changed, err := s.store.LiveChatMessage(m.ChatID)
	if err != nil {
		m.Silent = true
		log.Printf("[chat-state] live update: %v\n", err)
	} else {
		m.Silent = p.MutedAt(time.Now().Unix())
		if changed {
			s.bus.Publish(buspkg.Event{Type: "chat-state", Data: p})
		}
	}
	s.bus.Publish(buspkg.Event{Type: "message", Data: m})
	if err == nil && m.FromMe == 0 {
		s.bus.Publish(buspkg.Event{Type: "unread", Data: p})
	}
}

// Compare account identifiers directly, without a LID database lookup per row.
// A display name, phone-like group ID or outgoing message is not proof of identity.
// The value supplies a searchable number only when the ID is an opaque LID.
func (s *Service) selfChats() map[string]string {
	if s.client == nil || s.client.Store == nil {
		return nil
	}
	own := s.client.Store.GetJID().ToNonAD()
	ids := make(map[string]string, 2)
	if !own.IsEmpty() {
		ids[own.String()] = ""
	}
	if lid := s.client.Store.GetLID().ToNonAD(); !lid.IsEmpty() {
		ids[lid.String()] = own.User
	}
	return ids
}

func (s *Service) MarkSelfChats(rows []map[string]any, key string) {
	self := s.selfChats()
	for _, row := range rows {
		id, _ := row[key].(string)
		if phone, ok := self[id]; ok {
			row["is_self"] = true
			if phone != "" && key == "id" {
				row["self_phone"] = phone
			}
		}
	}
}

type ChatOption struct {
	IsSelf    bool   `json:"is_self,omitempty"`
	SelfPhone string `json:"self_phone,omitempty"`
	ID        string `json:"id"`
	Name      string `json:"name"`
	Type      string `json:"type"`
	Closed    bool   `json:"closed"`
	MuteUntil int64  `json:"mute_until"`
	Contact   bool   `json:"contact"`
}

func (s *Service) ChatOptions(ctx context.Context, query string) ([]ChatOption, error) {
	rows, err := s.store.ChatDirectory()
	if err != nil {
		return nil, err
	}
	options := make(map[string]ChatOption, len(rows))
	for _, row := range rows {
		options[row.ID] = ChatOption{ID: row.ID, Name: row.Name, Type: row.Type, Closed: row.Closed, MuteUntil: row.MuteUntil}
	}
	if s.client != nil && s.client.Store != nil && s.client.Store.Contacts != nil {
		contacts, e := s.client.Store.Contacts.GetAllContacts(ctx)
		if e != nil {
			return nil, fmt.Errorf("load WhatsApp contacts: %w", e)
		}
		for jid, c := range contacts {
			if jid.Server != types.DefaultUserServer && jid.Server != types.HiddenUserServer {
				continue
			}
			jid = s.canonicalJID(ctx, jid).ToNonAD()
			id := jid.String()
			if _, ok := options[id]; ok {
				continue
			}
			name := c.FullName
			if name == "" {
				name = c.FirstName
			}
			if name == "" {
				name = c.PushName
			}
			if name == "" {
				continue
			}
			options[id] = ChatOption{ID: id, Name: name, Type: "private", Contact: true}
		}
	}
	q := strings.ToLower(strings.TrimSpace(query))
	out := []ChatOption{}
	self := s.selfChats()
	for _, o := range options {
		o.SelfPhone, o.IsSelf = self[o.ID]
		if q == "" || (o.IsSelf && (strings.Contains("you (message yourself)", q) || strings.Contains(o.SelfPhone, q))) || strings.Contains(strings.ToLower(o.Name), q) || strings.Contains(strings.ToLower(o.ID), q) {
			out = append(out, o)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Contact != out[j].Contact {
			return !out[i].Contact
		}
		a, b := strings.ToLower(out[i].Name), strings.ToLower(out[j].Name)
		if a == b {
			return out[i].ID < out[j].ID
		}
		return a < b
	})
	return out, nil
}

// The chooser only opens a known chat or a contact from the linked account.
func (s *Service) OpenChat(ctx context.Context, id string) error {
	id = s.store.ResolveChat(id)
	var exists int
	if err := s.store.DB.QueryRow(`SELECT 1 FROM chats WHERE id=?`, id).Scan(&exists); err == nil {
		return nil
	}
	rows, err := s.ChatOptions(ctx, "")
	if err != nil {
		return err
	}
	for _, o := range rows {
		if o.ID == id {
			return s.store.OpenChat(o.ID, o.Name, o.Type)
		}
	}
	return fmt.Errorf("chat or WhatsApp contact not found")
}
