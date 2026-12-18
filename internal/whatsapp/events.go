package whatsapp

import (
	"context"
	"fmt"
	"log"

	"go.mau.fi/whatsmeow/types/events"

	buspkg "wisp/internal/events"
	"wisp/internal/model"
)

func (s *Service) handle(raw any) {
	switch e := raw.(type) {
	case *events.Connected:
		var a *string
		if s.client.Store.ID != nil {
			a = s.accountID(s.client.Store.ID.User)
		}
		s.mu.RLock()
		initialBootstrap := s.status.InitialBootstrap
		s.mu.RUnlock()
		s.set(model.Status{State: "connected", Account: a, InitialBootstrap: initialBootstrap})
		s.WakeReadSync()
	case *events.Disconnected:
		s.set(model.Status{State: "disconnected"})
	case *events.LoggedOut:
		if err := s.store.CancelReadSync(); err != nil {
			log.Printf("[read-sync] event=cancel_failed error=%q", err)
		}
		x := fmt.Sprint(e.Reason)
		code := "logged_out"
		s.set(model.Status{State: "error", Error: &x, ErrorCode: &code})
	case *events.AppStateSyncError:
		s.onReadAppStateError(e)
	case *events.AppStateSyncComplete:
		s.onReadAppStateComplete(e)
	case *events.Receipt:
		s.onReadReceipt(e)
	case *events.MarkChatAsRead:
		s.onChatRead(e)
	case *events.Message:
		s.onMessage(e)
	case *events.HistorySync:
		s.onHistory(e)
	case *events.PushName:
		s.onPushName(e)
	case *events.GroupInfo:
		s.onGroupInfo(e)
	case *events.MediaRetry:
		s.onMediaRetry(e)
	}
}

func (s *Service) onPushName(e *events.PushName) {
	if e == nil || e.NewPushName == "" {
		return
	}
	ctx := context.Background()
	jid := s.canonicalJID(ctx, e.JID)
	_ = s.store.AddAlias(e.JID.String(), jid.String(), jidKind(e.JID))
	if !e.JIDAlt.IsEmpty() {
		_ = s.store.AddAlias(e.JIDAlt.String(), jid.String(), jidKind(e.JIDAlt))
	}
	s.updateChatName(jid.String(), s.contactName(ctx, jid, e.NewPushName), "push_name")
}

func (s *Service) onGroupInfo(e *events.GroupInfo) {
	if e == nil || e.Name == nil || e.Name.Name == "" {
		return
	}
	name := e.Name.Name
	key := e.JID.String()
	s.groupMu.Lock()
	s.groupNames[key] = name
	s.groupMu.Unlock()
	s.updateChatName(key, name, "group_name")
}

func (s *Service) updateChatName(chat, name, reason string) {
	if err := s.store.UpdateChatName(chat, name); err != nil {
		log.Printf("[metadata] event=update_failed reason=%s error=%q", reason, err)
		return
	}
	s.bus.Publish(buspkg.Event{Type: "metadata", Data: map[string]any{"reason": reason, "chatId": chat}})
}
