package httpapi

import (
	"bufio"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"wisp/internal/events"
	"wisp/internal/whatsapp"
)

func TestBrowserFanout(t *testing.T) {
	bus := events.New()
	api := &Server{bus: bus, wa: whatsapp.New(nil, bus, whatsapp.Options{})}
	server := httptest.NewServer(http.HandlerFunc(api.sse))
	defer server.Close()
	client := server.Client()
	client.Timeout = 10 * time.Second
	var readers []*bufio.Reader
	for i := 0; i < 32; i++ {
		resp, err := client.Get(server.URL + "/api/events")
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		r := bufio.NewReader(resp.Body)
		for _, prefix := range []string{"event: connection", "data: ", "\n"} {
			line, err := r.ReadString('\n')
			if err != nil || !strings.HasPrefix(line, prefix) {
				t.Fatalf("client %d: %q, %v", i, line, err)
			}
		}
		readers = append(readers, r)
	}
	bus.Publish(events.Event{Type: "message", Data: "probe"})
	for i, r := range readers {
		for _, want := range []string{"event: message\n", "data: \"probe\"\n", "\n"} {
			line, err := r.ReadString('\n')
			if err != nil || line != want {
				t.Fatalf("client %d: %q, %v", i, line, err)
			}
		}
	}
}
