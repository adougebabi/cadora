package space

import (
	"context"
	"log"
	"net/http"
	"testing"
	"time"
)

// With the regular worker occupied, a second worker must still poll for merges.
func TestIndependentMergeWorker(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	polls := make(chan struct{}, 3)
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		polls <- struct{}{}
		<-r.Context().Done()
		w.WriteHeader(http.StatusNoContent)
	})
	n := &Node{Cfg: &Config{Server: "http://space.test"}, Log: log.Default(), HTTP: &http.Client{Transport: patrolTransport{handler}}, workers: map[int]bool{}, runCtx: ctx}
	defer func() { cancel(); n.wg.Wait() }()
	n.setSlots(1)
	for range 2 {
		select {
		case <-polls:
		case <-ctx.Done():
			t.Fatal("expected concurrent regular and merge polls")
		}
	}
	n.mu.Lock()
	defer n.mu.Unlock()
	if len(n.workers) != 2 || n.slots != 1 {
		t.Fatalf("workers=%d regular slots=%d", len(n.workers), n.slots)
	}
}
