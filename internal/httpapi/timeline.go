package httpapi

import (
	"context"
	"database/sql"
	"errors"
	"log"
	"net/http"
	"strconv"
	"wisp/internal/whatsapp"
)

func (s *Server) search(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		http.NotFound(w, r)
		return
	}
	limit := 50
	if x, _ := strconv.Atoi(r.URL.Query().Get("limit")); x > 0 {
		limit = x
	}
	// Cap the search result window like the timeline; an oversized limit only
	// amplifies the full-scan LIKE query.
	if limit > 200 {
		limit = 200
	}
	out, err := s.st.SearchContext(r.Context(), r.URL.Query().Get("q"), limit, r.URL.Query().Get("chat"))
	if err != nil {
		jsonOut(w, 500, map[string]string{"error": err.Error()})
		return
	}
	if rows, ok := out["chats"].([]map[string]any); ok {
		s.wa.MarkSelfChats(rows, "id")
	}
	if rows, ok := out["messages"].([]map[string]any); ok {
		s.wa.MarkSelfChats(rows, "chat_id")
		s.wa.ResolveMediaDimensions(r.Context(), rows)
		if !s.resolvePage(w, r, rows) {
			return
		}
	}
	jsonOut(w, 200, out)
}
func (s *Server) messageContext(w http.ResponseWriter, r *http.Request, chat, message string) {
	rows, err := s.st.MessageContext(chat, message, 25)
	if errors.Is(err, sql.ErrNoRows) {
		jsonOut(w, http.StatusNotFound, map[string]string{"error": "Message not found"})
		return
	}
	if err != nil {
		jsonOut(w, http.StatusInternalServerError, map[string]string{"error": "Could not load message context"})
		return
	}
	if !s.enrichTimeline(w, r, rows) {
		return
	}
	jsonOut(w, http.StatusOK, rows)
}

func (s *Server) timeline(w http.ResponseWriter, r *http.Request, id string) {
	limit := 50
	if x, _ := strconv.Atoi(r.URL.Query().Get("limit")); x > 0 {
		limit = x
	}
	if limit > 200 {
		limit = 200
	}
	var before *int64
	x := r.URL.Query().Get("beforeTs")
	if x == "" {
		x = r.URL.Query().Get("before")
	}
	if x != "" {
		if n, e := strconv.ParseInt(x, 10, 64); e == nil {
			before = &n
		}
	}
	beforeID := r.URL.Query().Get("beforeId")
	msgs, err := s.st.HistoryPage(r.Context(), id, limit, before, beforeID)
	// Always serve partial local pages immediately, including the newest page.
	if err == nil && before != nil && len(msgs) == 0 && r.URL.Query().Get("localOnly") != "1" {
		msgs, err = s.wa.OlderPage(r.Context(), id, beforeID, *before, limit)
	}
	if r.Context().Err() != nil {
		return
	}
	if err != nil {
		if errors.Is(err, whatsapp.ErrHistoryUnavailable) || errors.Is(err, context.DeadlineExceeded) {
			historyFailure(w, err)
		} else {
			log.Printf("[history] load failed: %v", err)
			jsonOut(w, 500, map[string]string{"error": "Could not load messages"})
		}
		return
	}
	if !s.enrichTimeline(w, r, msgs) {
		return
	}
	jsonOut(w, 200, msgs)
}

func (s *Server) enrichTimeline(w http.ResponseWriter, r *http.Request, rows []map[string]any) bool {
	for _, msg := range rows {
		if hm, ok := msg["has_media"].(int64); ok && hm != 0 {
			messageID, _ := msg["id"].(string)
			kind, _ := msg["type"].(string)
			status, _ := msg["media_status"].(string)
			if messageID != "" && !s.queueVisibleMedia(messageID, kind, status) {
				msg["media_deferred"] = true
			}
		}
	}
	s.wa.ResolveMediaDimensions(r.Context(), rows)
	if !s.resolvePage(w, r, rows) {
		return false
	}
	s.wa.ResolveLocationRows(r.Context(), rows)
	return true
}
func (s *Server) resolvePage(w http.ResponseWriter, r *http.Request, rows []map[string]any) bool {
	if err := s.wa.ResolveMentionRows(r.Context(), rows, "chat_id", "body", "id"); err != nil {
		log.Printf("[context] load: %v", err)
		jsonOut(w, http.StatusInternalServerError, map[string]string{"error": "Could not load message context"})
		return false
	}
	return true
}

func historyFailure(w http.ResponseWriter, err error) {
	code := http.StatusServiceUnavailable
	if errors.Is(err, context.DeadlineExceeded) {
		code = http.StatusGatewayTimeout
	}
	jsonOut(w, code, map[string]string{"error": "History temporarily unavailable. Retry."})
}
