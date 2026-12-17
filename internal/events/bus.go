package events

import "sync"

type Event struct {
	Type string
	Data any
}
type Bus struct {
	mu       sync.RWMutex
	next     int
	subs     map[int]chan Event
	reliable map[int]*mailbox
}

// A reliable subscriber buffers bursts in memory without blocking publishers or
// losing events when an SSE subscriber is slow. Pending events are not durable.
type mailbox struct {
	mu      sync.Mutex
	queue   []Event
	first   [1]Event // Inline storage for isolated events, released on dequeue.
	wake    chan struct{}
	stop    chan struct{}
	out     chan Event
	kind    string
	stopped bool
}

func New() *Bus { return &Bus{subs: map[int]chan Event{}, reliable: map[int]*mailbox{}} }

// maxMailboxQueue bounds the per-subscriber burst buffer. A stalled consumer
// (e.g. a push provider outage with serial retries) must not grow memory
// without limit; once the buffer is full, newer events are dropped.
const maxMailboxQueue = 1024

func (b *Bus) Publish(e Event) {
	b.mu.RLock()
	defer b.mu.RUnlock()
	for _, c := range b.subs {
		select {
		case c <- e:
		default:
		}
	}
	for _, m := range b.reliable {
		if m.kind != "*" && e.Type != m.kind {
			continue
		}
		m.mu.Lock()
		if m.stopped || len(m.queue) >= maxMailboxQueue {
			// A stalled browser must reconnect and reconcile instead of silently
			// continuing after a dropped event. Provider queues are independent.
			if m.kind == "*" && !m.stopped {
				m.stopped = true
				m.queue = nil
				m.first[0] = Event{}
				close(m.stop)
			}
			m.mu.Unlock()
			continue
		}
		if len(m.queue) == 0 {
			m.queue = m.first[:0]
		}
		m.queue = append(m.queue, e)
		if len(m.queue) == 2 {
			// append moved the burst to a larger slice. Do not retain its first payload.
			m.first[0] = Event{}
		}
		m.mu.Unlock()
		select {
		case m.wake <- struct{}{}:
		default:
		}
	}
}
func (b *Bus) Subscribe() (int, <-chan Event) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.next++
	c := make(chan Event, 64)
	b.subs[b.next] = c
	return b.next, c
}
func (b *Bus) SubscribeReliable(kind string) (int, <-chan Event) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.next++
	m := &mailbox{wake: make(chan struct{}, 1), stop: make(chan struct{}), out: make(chan Event), kind: kind}
	b.reliable[b.next] = m
	go m.run()
	return b.next, m.out
}
func (m *mailbox) run() {
	defer close(m.out)
	for {
		select {
		case <-m.stop:
			return
		default:
		}
		m.mu.Lock()
		if len(m.queue) == 0 {
			m.queue = nil
			m.mu.Unlock()
			select {
			case <-m.stop:
				return
			case <-m.wake:
			}
			continue
		}
		e := m.queue[0]
		m.queue[0] = Event{}
		m.queue = m.queue[1:]
		m.mu.Unlock()
		select {
		case <-m.stop:
			return
		case m.out <- e:
		}
	}
}
func (b *Bus) Unsubscribe(id int) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if c := b.subs[id]; c != nil {
		delete(b.subs, id)
		close(c)
	}
	if m := b.reliable[id]; m != nil {
		delete(b.reliable, id)
		if !m.stopped {
			close(m.stop)
		}
	}
}
