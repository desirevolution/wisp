package store

import (
	"path/filepath"
	"testing"
)

func BenchmarkChatQueries(b *testing.B) {
	s, err := Open(filepath.Join(b.TempDir(), "bench.db"))
	if err != nil {
		b.Fatal(err)
	}
	defer s.DB.Close()
	_, err = s.DB.Exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<2000)
 INSERT INTO chats(id,name,type,last_message_at,created_at,updated_at) SELECT i,'Chat '||i,'private',i,0,0 FROM n;
 INSERT INTO messages(id,chat_id,type,body,timestamp,created_at) SELECT id,id,'chat',hex(zeroblob(100)),last_message_at,0 FROM chats;
 INSERT INTO app_config SELECT 'chat-state:'||id,json_object('chat_id',id,'closed',json(case when cast(id as integer)%5=0 then 'true' else 'false' end),'mute_until',0),0 FROM chats;`)
	if err != nil {
		b.Fatal(err)
	}
	b.Run("Initial", func(b *testing.B) {
		for b.Loop() {
			_, err := s.RecentChatIDs(10)
			if err != nil {
				b.Fatal(err)
			}
		}
	})
	b.Run("Picker", func(b *testing.B) {
		for b.Loop() {
			_, err := s.ChatDirectory()
			if err != nil {
				b.Fatal(err)
			}
		}
	})
}

func TestChatProjections(t *testing.T) {
	s := contextStore(t)
	if rows, err := s.VisibleChats(); err != nil || rows == nil || len(rows) != 0 {
		t.Fatal(rows, err)
	}
	_, err := s.DB.Exec(`INSERT INTO chats(id,name,type,last_message_at,created_at,updated_at) VALUES
 ('old',NULL,'private',1,0,0),('new','New','group',2,0,0),('hidden','Closed','private',3,0,0);
 INSERT INTO messages(id,chat_id,type,body,timestamp,created_at) VALUES
 ('a','new','chat','first',2,0),('b','new','chat','second',2,0);`)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.ChangeChatState("hidden", "close", 0); err != nil {
		t.Fatal(err)
	}
	if _, err = s.ChangeChatState("new", "mute", -1); err != nil {
		t.Fatal(err)
	}
	rows, err := s.VisibleChats()
	if err != nil || len(rows) != 2 || rows[0]["id"] != "new" || rows[0]["last_body"] != "second" || rows[0]["mute_until"] != int64(-1) || rows[1]["last_message_id"] != nil || rows[1]["mute_until"] != int64(0) {
		t.Fatal(rows, err)
	}
	entries, err := s.ChatDirectory()
	if err != nil || len(entries) != 3 {
		t.Fatal(entries, err)
	}
	for _, c := range entries {
		if c.Closed != (c.ID == "hidden") || (c.MuteUntil == -1) != (c.ID == "new") {
			t.Fatal(c)
		}
	}
	ids, err := s.RecentChatIDs(1)
	if err != nil || len(ids) != 1 || ids[0] != "hidden" {
		t.Fatal(ids, err)
	}
	if ids, err = s.RecentChatIDs(0); err != nil || len(ids) > 0 {
		t.Fatal(ids, err)
	}
}

func TestSkipUnchangedConfigAndAlias(t *testing.T) {
	s := contextStore(t)
	for _, id := range []string{"a", "b"} {
		if err := s.OpenChat(id, id, "private"); err != nil {
			t.Fatal(err)
		}
	}
	changes := func() int64 {
		var n int64
		if err := s.DB.QueryRow("SELECT total_changes()").Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	write := func(v bool, id string) {
		if err := s.SetConfigBool("flag", v); err != nil {
			t.Fatal(err)
		}
		if err := s.AddAlias("alias", id, "private"); err != nil {
			t.Fatal(err)
		}
	}
	write(true, "a")
	before := changes()
	write(true, "a")
	if changes() != before {
		t.Fatal("identical values triggered writes")
	}
	write(false, "b")
	if s.ConfigBool("flag", true) || s.ResolveChat("alias") != "b" {
		t.Fatal("changed values lost")
	}
}
