package store

import "database/sql"

const chatSettingsJoin = `LEFT JOIN app_config p ON p.key='` + chatStatePrefix + `'||c.id`

// RecentChatIDs keeps the bootstrap limit in SQLite. Include closed chats
// because closing a chat only affects visibility, not history repair.
func (s *Store) RecentChatIDs(limit int) ([]string, error) {
	if limit <= 0 {
		return nil, nil
	}
	rows, err := s.DB.Query("SELECT id FROM chats ORDER BY last_message_at DESC LIMIT ?", limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

type ChatEntry struct {
	ID, Name, Type string
	Closed         bool
	MuteUntil      int64
}

// ChatDirectory includes closed chats so the picker can reopen them.
// It needs neither message previews nor the full read state.
func (s *Store) ChatDirectory() ([]ChatEntry, error) {
	rows, err := s.DB.Query(`SELECT c.id, COALESCE(c.name,''), c.type,
 COALESCE(json_extract(p.value,'$.closed'),0),
 COALESCE(json_extract(p.value,'$.mute_until'),0)
 FROM chats c ` + chatSettingsJoin)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var entries []ChatEntry
	for rows.Next() {
		var c ChatEntry
		if err := rows.Scan(&c.ID, &c.Name, &c.Type, &c.Closed, &c.MuteUntil); err != nil {
			return nil, err
		}
		entries = append(entries, c)
	}
	return entries, rows.Err()
}

// VisibleChats returns the sidebar data from one consistent SQLite snapshot.
func (s *Store) VisibleChats() ([]map[string]any, error) {
	r, e := s.DB.Query(`SELECT c.id,c.name,c.type,c.last_message_at,m.body,m.type,m.from_me,m.sender_name,m.id,
   COALESCE(json_extract(p.value,'$.mute_until'),0)
 FROM chats c ` + chatSettingsJoin + `
 LEFT JOIN messages m ON m.id=(SELECT id FROM messages WHERE chat_id=c.id ORDER BY timestamp DESC,id DESC LIMIT 1)
 WHERE COALESCE(json_extract(p.value,'$.closed'),0)=0
 ORDER BY c.last_message_at DESC`)
	if e != nil {
		return nil, e
	}
	defer r.Close()
	out := []map[string]any{}
	for r.Next() {
		var id, typ string
		var name, body, mt, sn, mid sql.NullString
		var muteUntil int64
		var ts, fm sql.NullInt64
		if e = r.Scan(&id, &name, &typ, &ts, &body, &mt, &fm, &sn, &mid, &muteUntil); e != nil {
			return nil, e
		}
		out = append(out, map[string]any{"id": id, "mute_until": muteUntil, "name": nullable(name), "type": typ, "last_message_at": nullableInt(ts), "last_body": nullable(body), "last_type": nullable(mt), "last_from_me": nullableInt(fm), "last_sender_name": nullable(sn), "last_message_id": nullable(mid)})
	}
	return out, r.Err()
}
