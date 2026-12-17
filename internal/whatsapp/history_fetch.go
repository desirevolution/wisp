package whatsapp

import (
	"context"
	"errors"
	"log"
	"time"

	"wisp/internal/store"
)

const (
	historyBudget  = 60 * time.Second
	historyAttempt = 15 * time.Second
	gapThreshold   = 7 * 24 * 60 * 60
)

var ErrHistoryUnavailable = errors.New("history unavailable")

type historyLoader struct {
	st    *store.Store
	fetch func(context.Context, string, string, int) error
}

func (h historyLoader) request(ctx context.Context, chat, anchor string, limit int) error {
	attempt, cancel := context.WithTimeout(ctx, historyAttempt)
	defer cancel()
	if err := attempt.Err(); err != nil {
		return err
	}
	err := h.fetch(attempt, chat, anchor, limit)
	if attempt.Err() != nil {
		return attempt.Err()
	}
	return err
}

// Both bootstrap and explicit paging use the same gap boundaries.
// Return whether a gap was found so callers can recheck their local view.
func (h historyLoader) repair(ctx context.Context, chat string, limit int) bool {
	gap, err := h.st.LargestHistoryGap(ctx, chat, gapThreshold)
	if err != nil {
		log.Printf("[history] gap detection failed: %v", err)
		return false
	}
	if gap == nil {
		return false
	}
	id, ts := gap.UpperID, gap.UpperTS
	for range 12 {
		done, err := h.st.HistoryExhausted(ctx, chat)
		if err != nil || done {
			break
		}
		if err = h.request(ctx, chat, id, limit); err != nil {
			log.Printf("[history] gap fetch failed: %v", err)
			break
		}
		id, ts, err = h.st.NextGapAnchor(ctx, chat, id, ts, gap.LowerTS)
		if err != nil {
			log.Printf("[history] gap anchor failed: %v", err)
			break
		}
		if id == "" {
			break
		}
	}
	return true
}

func (s *Service) healInitialGap(chat string) bool {
	ctx, cancel := context.WithTimeout(s.rootCtx, historyBudget)
	defer cancel()
	h := historyLoader{s.store, s.fetchOlder}
	if !h.repair(ctx, chat, 50) {
		return false
	}
	gap, err := s.store.LargestHistoryGap(ctx, chat, gapThreshold)
	return err == nil && gap == nil
}

func (s *Service) OlderPage(ctx context.Context, chat, beforeID string, before int64, limit int) ([]map[string]any, error) {
	h := historyLoader{s.store, s.fetchOlder}
	return h.olderPage(ctx, chat, beforeID, before, limit, historyBudget)
}

func (h historyLoader) olderPage(parent context.Context, chat, beforeID string, before int64, limit int, budget time.Duration) ([]map[string]any, error) {
	ctx, cancel := context.WithTimeout(parent, budget)
	defer cancel()
	done, err := h.st.HistoryExhausted(ctx, chat)
	if err != nil || done {
		return nil, err
	}
	recheck := h.repair(ctx, chat, limit)
	var fetchErr error
	// Protocol-only pages can leave the original browser boundary empty.
	for attempts := 0; ; {
		if parent.Err() != nil {
			return nil, parent.Err()
		}
		if recheck {
			// A late import may have committed even if the network wait timed out.
			rows, err := h.st.HistoryPage(parent, chat, limit, &before, beforeID)
			if err != nil || len(rows) > 0 {
				return rows, err
			}
			done, err := h.st.HistoryExhausted(parent, chat)
			if err != nil || done {
				return rows, err
			}
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
		if errors.Is(fetchErr, context.DeadlineExceeded) {
			return nil, fetchErr
		}
		if fetchErr != nil || attempts == 3 {
			return nil, ErrHistoryUnavailable
		}
		fetchErr = h.request(ctx, chat, beforeID, limit)
		attempts++
		recheck = true
	}
}
