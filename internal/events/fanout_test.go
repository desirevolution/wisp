package events

import "testing"

func BenchmarkBrowserFanout(b *testing.B) {
	bus := New()
	clients := make([]<-chan Event, 32)
	for i := range clients {
		id, stream := bus.SubscribeReliable("*")
		defer bus.Unsubscribe(id)
		clients[i] = stream
	}
	e := Event{Type: "message", Data: "test"}
	for b.Loop() {
		bus.Publish(e)
		for _, ch := range clients {
			<-ch
		}
	}
}
