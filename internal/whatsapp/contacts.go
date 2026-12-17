package whatsapp

import (
	"context"
	"log"
	"time"

	"go.mau.fi/whatsmeow/types"

	buspkg "wisp/internal/events"
)

func (s *Service) canonicalJID(ctx context.Context, j types.JID) types.JID {
	if j.IsEmpty() {
		return j
	}
	if j.Server == types.HiddenUserServer && s.client != nil && s.client.Store != nil && s.client.Store.LIDs != nil {
		if pn, e := s.client.Store.LIDs.GetPNForLID(ctx, j); e == nil && !pn.IsEmpty() {
			return pn
		}
	}
	return j
}
func bestContactName(ci types.ContactInfo, fallback string) string {
	if ci.FullName != "" {
		return ci.FullName
	}
	if ci.BusinessName != "" {
		return ci.BusinessName
	}
	if ci.PushName != "" {
		return ci.PushName
	}
	if ci.FirstName != "" {
		return ci.FirstName
	}
	return fallback
}
func (s *Service) contactName(ctx context.Context, j types.JID, fallback string) string {
	if s.client == nil || s.client.Store == nil || s.client.Store.Contacts == nil {
		return fallback
	}
	if ci, e := s.client.Store.Contacts.GetContact(ctx, j); e == nil && ci.Found {
		return bestContactName(ci, fallback)
	}
	return fallback
}

func (s *Service) groupName(ctx context.Context, j types.JID, fallback string) string {
	key := j.String()
	s.groupMu.RLock()
	name := s.groupNames[key]
	s.groupMu.RUnlock()
	if name != "" {
		return name
	}
	if s.client == nil || j.Server != types.GroupServer {
		return fallback
	}
	cctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	info, err := s.client.GetGroupInfo(cctx, j)
	if err != nil || info == nil || info.Name == "" {
		return fallback
	}
	s.groupMu.Lock()
	s.groupNames[key] = info.Name
	s.groupMu.Unlock()
	return info.Name
}

// cachedGroupName reads the cache only; it never blocks the event pump.
func (s *Service) cachedGroupName(j types.JID) string {
	s.groupMu.RLock()
	defer s.groupMu.RUnlock()
	return s.groupNames[j.String()]
}

// warmGroupName fetches a group name off the event pump, stores it and fills
// an unnamed chat row so the next message and the UI see the real name.
func (s *Service) warmGroupName(chat types.JID) {
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	name := s.groupName(ctx, chat, "")
	if name == "" {
		return
	}
	if err := s.store.SetChatNameIfEmpty(chat.String(), name); err != nil {
		log.Printf("[group] chat name update failed: %v", err)
	}
	s.bus.Publish(buspkg.Event{Type: "metadata", Data: map[string]any{"reason": "group_name", "chat": chat.String()}})
}

func jidKind(j types.JID) string {
	if j.Server == types.HiddenUserServer {
		return "lid"
	}
	if j.Server == types.GroupServer {
		return "group"
	}
	return "pn"
}
