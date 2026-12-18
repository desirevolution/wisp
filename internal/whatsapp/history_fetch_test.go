package whatsapp

import (
	"context"
	"errors"
	"testing"
	"time"
	"wisp/internal/model"
)

func TestHistorySharedDeadlineAndBoundary(t *testing.T) {
	s := mentionService(t)
	save := func(id string, ts int64) {
		if _, err := s.store.Save(model.Message{ID: id, WhatsAppID: id, ChatID: "c", Type: "chat", Timestamp: ts}, "C", "private"); err != nil {
			t.Fatal(err)
		}
	}
	save("low", 10)
	save("high", gapThreshold+20)
	anchor, err := s.store.HistoryAnchor(t.Context(), "c", "high")
	if err != nil || anchor.Timestamp != gapThreshold+20 || anchor.SenderID != nil {
		t.Fatal(anchor, err)
	}
	if _, err := s.store.HistoryAnchor(t.Context(), "other", "high"); err == nil {
		t.Fatal("cross-chat anchor")
	}
	var first time.Time
	var calls int
	h := historyLoader{s.store, func(ctx context.Context, chat, id string, count int) error {
		deadline, ok := ctx.Deadline()
		if !ok || chat != "c" || count != 50 {
			t.Fatal(chat, count, deadline)
		}
		calls++
		switch calls {
		case 1:
			first = deadline
			if id != "high" {
				t.Fatal(id)
			}
			save("middle", 100)
		case 2:
			if id != "middle" {
				t.Fatal(id)
			}
		case 3:
			if id != "low" {
				t.Fatal(id)
			}
			save("older", 5)
		default:
			t.Fatal("unexpected extra request")
		}
		if !deadline.Equal(first) {
			t.Fatal("budget restarted")
		}
		return nil
	}}
	rows, err := h.olderPage(t.Context(), "c", "low", 10, 50, time.Second)
	if err != nil || calls != 3 || len(rows) != 1 || rows[0]["id"] != "older" {
		t.Fatal(rows, calls, err)
	}
}

func TestHistoryDeadlineAndLateCommit(t *testing.T) {
	for _, late := range []bool{false, true} {
		s := mentionService(t)
		calls := 0
		h := historyLoader{s.store, func(ctx context.Context, chat, id string, count int) error {
			calls++
			if late {
				if _, err := s.store.Save(model.Message{ID: "late", WhatsAppID: "late", ChatID: chat, Timestamp: 1, Type: "chat"}, "C", "private"); err != nil {
					t.Fatal(err)
				}
			}
			<-ctx.Done()
			return ctx.Err()
		}}
		rows, err := h.olderPage(t.Context(), "c", "start", 2, 50, 100*time.Millisecond)
		if calls != 1 {
			t.Fatal(calls)
		}
		if late {
			if err != nil || len(rows) != 1 || rows[0]["id"] != "late" {
				t.Fatal(rows, err)
			}
		} else if !errors.Is(err, context.DeadlineExceeded) {
			t.Fatal(err)
		}
	}
}

func TestHistoryProtocolOnlyAndCancellation(t *testing.T) {
	s := mentionService(t)
	calls := 0
	h := historyLoader{s.store, func(ctx context.Context, chat, id string, count int) error {
		calls++
		deadline, ok := ctx.Deadline()
		if !ok || time.Until(deadline) > 15*time.Second {
			t.Fatal(deadline)
		}
		return nil
	}}
	_, err := h.olderPage(t.Context(), "c", "m", 2, 50, historyBudget)
	if !errors.Is(err, ErrHistoryUnavailable) || calls != 3 {
		t.Fatal(calls, err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	_, err = h.olderPage(ctx, "c", "m", 2, 50, historyBudget)
	if !errors.Is(err, context.Canceled) || calls != 3 {
		t.Fatal(calls, err)
	}
}

func TestHistoryGapStopsAtTwelvePages(t *testing.T) {
	s := mentionService(t)
	save := func(id string, ts int64) {
		if _, err := s.store.Save(model.Message{ID: id, WhatsAppID: id, ChatID: "c", Type: "chat", Timestamp: ts}, "C", "private"); err != nil {
			t.Fatal(err)
		}
	}
	save("low", 1)
	save("high", gapThreshold+100)
	calls := 0
	h := historyLoader{s.store, func(ctx context.Context, chat, id string, count int) error {
		calls++
		save(id+"x", gapThreshold+100-int64(calls))
		return nil
	}}
	if !h.repair(t.Context(), "c", 50) || calls != 12 {
		t.Fatal(calls)
	}
	if err := s.store.SetHistoryExhausted("c", true); err != nil {
		t.Fatal(err)
	}
	if _, err := h.olderPage(t.Context(), "c", "low", 1, 50, historyBudget); err != nil || calls != 12 {
		t.Fatal(calls, err)
	}
}
