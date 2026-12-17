package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"log"
	"wisp/internal/model"
)

// Keep the input position so repeated IDs and mixed-chat search results stay distinct.
type pageKeys [][2]string

func messageKeys(rows []map[string]any) pageKeys {
	keys := make(pageKeys, len(rows))
	for i, r := range rows {
		keys[i][0], _ = r["chat_id"].(string)
		keys[i][1], _ = r["id"].(string)
	}
	return keys
}

type pageReader interface {
	QueryContext(context.Context, string, ...any) (*sql.Rows, error)
}

func (keys pageKeys) query(ctx context.Context, db pageReader, query string, scan func(*sql.Rows) error) error {
	data, err := json.Marshal(keys)
	if err != nil {
		return err
	}
	const prefix = `WITH page(pos,chat,id) AS MATERIALIZED (
 SELECT key,json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?)
 ) `
	rs, err := db.QueryContext(ctx, prefix+query, string(data))
	if err != nil {
		return err
	}
	defer rs.Close()
	for rs.Next() {
		if err := scan(rs); err != nil {
			return err
		}
	}
	return rs.Err()
}

// Close the cursor before callers merge aliases on the single SQLite connection.
func (s *Store) PageReactionActors(ctx context.Context, rows []map[string]any) (map[int][]string, error) {
	return s.pageActors(ctx, messageKeys(rows))
}
func (s *Store) pageActors(ctx context.Context, keys pageKeys) (map[int][]string, error) {
	actors := make(map[int][]string)
	if len(keys) == 0 {
		return actors, nil
	}
	err := keys.query(ctx, s.DB, `SELECT pos,actor_id FROM page CROSS JOIN reactions
 WHERE chat_id=chat AND message_id=page.id`, func(rs *sql.Rows) error {
		var i int
		var actor string
		if err := rs.Scan(&i, &actor); err != nil {
			return err
		}
		actors[i] = append(actors[i], actor)
		return nil
	})
	return actors, err
}

func (s *Store) EnrichMessageRows(ctx context.Context, rows []map[string]any) error {
	if len(rows) == 0 {
		return nil
	}
	keys := messageKeys(rows)
	tx, err := s.DB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return err
	}
	defer tx.Rollback()
	edits := make([]model.EditState, len(rows))
	reactions := make([][]model.Reaction, len(rows))

	if err := keys.loadMetadata(ctx, tx, rows, edits, reactions); err != nil {
		return err
	}
	if err := keys.loadReactions(ctx, tx, reactions); err != nil {
		return err
	}
	if err := keys.loadEdits(ctx, tx, edits); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return err
	}
	for i, row := range rows {
		if reactions[i] == nil {
			continue
		}
		e := edits[i]
		if e.EditedAt > 0 {
			row["body"] = e.Body
		}
		row["edited"] = e.EditedAt > 0
		row["edited_at"] = e.EditedAt
		row["edit_version"] = e.Version
		row["edit_history"] = e.History
		row["edit_original_available"] = e.OriginalAvailable
		row["reactions"] = reactions[i]
	}
	return nil
}

func (keys pageKeys) loadMetadata(ctx context.Context, tx *sql.Tx, rows []map[string]any, edits []model.EditState, reactions [][]model.Reaction) error {
	var quotes pageKeys
	var positions []int
	err := keys.query(ctx, tx, `SELECT pos,COALESCE(reply_json,''),COALESCE(version,0),d.message_id IS NOT NULL
 FROM page LEFT JOIN message_context c ON c.message_id=page.id
 LEFT JOIN reaction_versions v ON v.chat_id=chat AND v.message_id=page.id
 LEFT JOIN message_deletions d ON d.chat_id=chat AND d.message_id=page.id`, func(rs *sql.Rows) error {
		var i int
		var raw string
		var version int64
		var deleted bool
		if err := rs.Scan(&i, &raw, &version, &deleted); err != nil {
			return err
		}
		if keys[i][0] == "" || keys[i][1] == "" {
			return nil
		}
		rows[i]["deleted"] = deleted
		rows[i]["reaction_version"] = version
		reactions[i] = []model.Reaction{}
		edits[i].History = []model.MessageVersion{}
		delete(rows[i], "reply")
		if raw != "" && raw != "null" {
			var q model.Quote
			if err := json.Unmarshal([]byte(raw), &q); err != nil {
				log.Printf("[context] invalid quote message=%s: %v", keys[i][1], err)
				return nil
			}
			chat := q.ChatID
			if chat == "" {
				chat = keys[i][0]
			}
			rows[i]["reply"] = &q
			quotes = append(quotes, [2]string{chat, q.MessageID})
			positions = append(positions, i)
		}
		return nil
	})
	if err != nil {
		return err
	}
	if len(quotes) > 0 {
		err = quotes.query(ctx, tx, `SELECT pos,d.message_id IS NOT NULL,COALESCE(m.id,''),
 COALESCE((SELECT MAX(timestamp_ms) FROM message_edits WHERE chat_id=page.chat AND message_id=page.id),0)
 FROM page LEFT JOIN message_deletions d ON d.chat_id=chat AND d.message_id=page.id
 LEFT JOIN media m ON m.message_id=page.id AND m.chat_id=chat AND m.type IN ('image','sticker')`, func(rs *sql.Rows) error {
			var pos int
			var deleted bool
			var media string
			var latest int64
			if err := rs.Scan(&pos, &deleted, &media, &latest); err != nil {
				return err
			}
			row := rows[positions[pos]]
			q := row["reply"].(*model.Quote)
			q.Deleted = deleted
			q.MediaID = ""
			if q.Type == "image" || q.Type == "sticker" {
				q.MediaID = media
			}
			ts, _ := row["timestamp"].(int64)
			q.OriginalEdited = latest > ts*1000
			return nil
		})
		if err != nil {
			return err
		}
	}

	return nil
}
func (keys pageKeys) loadReactions(ctx context.Context, tx *sql.Tx, reactions [][]model.Reaction) error {
	return keys.query(ctx, tx, `SELECT pos,chat_id,message_id,actor_id,actor_name,from_me,emoji,timestamp_ms
 FROM page CROSS JOIN reactions WHERE chat_id=chat AND message_id=page.id AND emoji<>''
 ORDER BY pos,timestamp_ms,actor_id`, func(rs *sql.Rows) error {
		var i int
		var r model.Reaction
		if err := rs.Scan(&i, &r.ChatID, &r.MessageID, &r.ActorID, &r.ActorName, &r.FromMe, &r.Emoji, &r.TimestampMS); err != nil {
			return err
		}
		reactions[i] = append(reactions[i], r)
		return nil
	})
}

func (keys pageKeys) loadEdits(ctx context.Context, tx pageReader, edits []model.EditState) error {
	// Originals precede revisions. The final revision is the visible body.
	err := keys.query(ctx, tx, `SELECT pos,1 AS original,body,type,timestamp_ms,mentions,'' AS digest
 FROM page CROSS JOIN message_edit_originals WHERE chat_id=chat AND message_id=page.id
 UNION ALL SELECT pos,0,body,type,timestamp_ms,mentions,digest
 FROM page CROSS JOIN message_edits WHERE chat_id=chat AND message_id=page.id
 ORDER BY pos,original DESC,timestamp_ms,digest`, func(rs *sql.Rows) error {
		var i int
		var v model.MessageVersion
		var mentions, digest string
		if err := rs.Scan(&i, &v.Original, &v.Body, &v.Type, &v.TimestampMS, &mentions, &digest); err != nil {
			return err
		}
		if err := json.Unmarshal([]byte(mentions), &v.MentionJIDs); err != nil {
			v.MentionJIDs = nil
			log.Printf("[context] invalid edit mentions message=%s: %v", keys[i][1], err)
		}
		e := &edits[i]
		e.History = append(e.History, v)
		e.Version++
		if v.Original {
			e.OriginalAvailable = true
		} else {
			e.MentionJIDs = v.MentionJIDs
			e.Body = v.Body
			e.EditedAt = v.TimestampMS
		}
		return nil
	})

	if err != nil {
		return err
	}
	for i := range edits {
		e := &edits[i]
		if e.EditedAt > 0 {
			e.History = e.History[:len(e.History)-1]
		}
	}
	return nil
}

func chatKeys(chat string, ids []string) pageKeys {
	keys := make(pageKeys, len(ids))
	for i, id := range ids {
		keys[i] = [2]string{chat, id}
	}
	return keys
}

func (s *Store) EditStates(ctx context.Context, chat string, ids []string) ([]model.EditState, error) {
	states := make([]model.EditState, len(ids))
	if len(ids) == 0 {
		return states, nil
	}
	for i, id := range ids {
		states[i] = model.EditState{ChatID: chat, MessageID: id, History: []model.MessageVersion{}}
	}
	if err := chatKeys(chat, ids).loadEdits(ctx, s.DB, states); err != nil {
		return nil, err
	}
	return states, nil
}

func (s *Store) ChatReactionActors(ctx context.Context, chat string, ids []string) (map[int][]string, error) {
	return s.pageActors(ctx, chatKeys(chat, ids))
}

func (s *Store) ReactionStates(ctx context.Context, chat string, ids []string) ([]model.ReactionState, error) {
	states := make([]model.ReactionState, len(ids))
	if len(ids) == 0 {
		return states, nil
	}
	keys := chatKeys(chat, ids)
	tx, err := s.DB.BeginTx(ctx, &sql.TxOptions{ReadOnly: true})
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()
	reactions := make([][]model.Reaction, len(ids))
	for i, id := range ids {
		states[i] = model.ReactionState{ChatID: chat, MessageID: id}
		reactions[i] = []model.Reaction{}
	}
	// A removed reaction still has a version, even when no emoji is visible.
	err = keys.query(ctx, tx, `SELECT pos,version FROM page CROSS JOIN reaction_versions
 WHERE chat_id=chat AND message_id=page.id`, func(rs *sql.Rows) error {
		var i int
		var version int64
		if err := rs.Scan(&i, &version); err != nil {
			return err
		}
		states[i].Version = version
		return nil
	})
	if err != nil {
		return nil, err
	}
	if err := keys.loadReactions(ctx, tx, reactions); err != nil {
		return nil, err
	}
	for i := range states {
		states[i].Reactions = reactions[i]
	}
	return states, tx.Commit()
}
