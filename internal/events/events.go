// Package events fans out change notifications to connected browsers (server-sent events).
package events

import "sync"

// Hub delivers topic lists to subscribers. Slow subscribers drop events instead of blocking writers;
// the client refetches on reconnect, so a dropped event only delays an update.
type Hub struct {
	mu   sync.Mutex
	subs map[chan []string]struct{}
}

func New() *Hub { return &Hub{subs: map[chan []string]struct{}{}} }

func (h *Hub) Subscribe() (<-chan []string, func()) {
	ch := make(chan []string, 16)
	h.mu.Lock()
	h.subs[ch] = struct{}{}
	h.mu.Unlock()
	return ch, func() {
		h.mu.Lock()
		delete(h.subs, ch)
		h.mu.Unlock()
	}
}

func (h *Hub) Publish(topics ...string) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for ch := range h.subs {
		select {
		case ch <- topics:
		default:
		}
	}
}
