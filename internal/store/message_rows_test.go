package store

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"testing"

	"wisp/internal/model"
)

func TestMessageContextUsesStableNeighborsAtSameTimestamp(t *testing.T) {
	s := contextStore(t)
	for i := 0; i < 80; i++ {
		id := fmt.Sprintf("m%02d", i)
		if _, err := s.Save(model.Message{ID: id, WhatsAppID: id, ChatID: "chat", Timestamp: 100}, "Chat", "private"); err != nil {
			t.Fatal(err)
		}
	}
	rows, err := s.MessageContext("chat", "m60", 3)
	if err != nil || len(rows) != 7 {
		t.Fatalf("context returned %d rows: %v", len(rows), err)
	}
	for i, row := range rows {
		if want := fmt.Sprintf("m%02d", 57+i); row["id"] != want {
			t.Fatalf("row %d: got %v, want %s", i, row["id"], want)
		}
	}
}

func TestSearchContextLimitsMessagesToSelectedChat(t *testing.T) {
	s := contextStore(t)
	for _, id := range []string{"first", "second"} {
		if _, err := s.Save(model.Message{ID: id, WhatsAppID: id, ChatID: id, Type: "chat", Body: "shared phrase", Timestamp: 10}, id, "private"); err != nil {
			t.Fatal(err)
		}
	}
	result, err := s.SearchContext(context.Background(), "shared", 50, "second")
	if err != nil {
		t.Fatal(err)
	}
	rows := result["messages"].([]map[string]any)
	if len(rows) != 1 || rows[0]["id"] != "second" || len(result["chats"].([]map[string]any)) != 0 {
		t.Fatalf("unexpected scoped search result: %#v", result)
	}
}

func TestMessageOrderAcrossCursor(t *testing.T) {
	data, err := os.ReadFile("testdata/message-order.json")
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	if err := json.Unmarshal(data, &ids); err != nil {
		t.Fatal(err)
	}
	s := contextStore(t)
	ts := int64(100)
	for _, id := range ids {
		if _, err := s.Save(model.Message{ID: id, WhatsAppID: id, ChatID: "chat", Timestamp: ts}, "Chat", "private"); err != nil {
			t.Fatal(err)
		}
	}
	for i, id := range ids {
		rows, err := s.Messages("chat", 10, &ts, id)
		if err != nil || len(rows) != i {
			t.Fatalf("before %q got %d rows: %v", id, len(rows), err)
		}
		for j, row := range rows {
			if row["id"] != ids[j] {
				t.Fatalf("before %q at %d got %v, want %q", id, j, row["id"], ids[j])
			}
		}
	}
}

func TestHistoryBoundaryWrite(t *testing.T) {
	s := contextStore(t)
	if _, err := s.DB.Exec("INSERT INTO chats(id,type,created_at,updated_at) VALUES('c','private',1,1)"); err != nil {
		t.Fatal(err)
	}
	for _, want := range []bool{true, false} {
		if err := s.SetHistoryExhausted("c", want); err != nil {
			t.Fatal(err)
		}
		if got, err := s.HistoryExhausted(t.Context(), "c"); err != nil || got != want {
			t.Fatal(got, err)
		}
	}
	if _, err := s.DB.Exec("CREATE TRIGGER reject_boundary BEFORE UPDATE OF history_exhausted ON chats BEGIN SELECT RAISE(FAIL,'blocked'); END"); err != nil {
		t.Fatal(err)
	}
	if err := s.SetHistoryExhausted("c", true); err == nil {
		t.Fatal("lost write error")
	}
}
