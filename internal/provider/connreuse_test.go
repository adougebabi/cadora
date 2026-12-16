package provider

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// countConns serves h over HTTP/1.1 and counts the TCP connections clients open.
func countConns(t *testing.T, h http.HandlerFunc) (*httptest.Server, *atomic.Int32) {
	var n atomic.Int32
	srv := httptest.NewUnstartedServer(h)
	srv.Config.ConnState = func(_ net.Conn, s http.ConnState) {
		if s == http.StateNew {
			n.Add(1)
		}
	}
	srv.Start()
	t.Cleanup(srv.Close)
	return srv, &n
}

// Several calls at once to one HTTP/1.1 endpoint keep their connections: the next batch opens none.
func TestConcurrentCallsReuseConnections(t *testing.T) {
	const n = 6
	var mu sync.Mutex
	arrived, gate := 0, make(chan struct{})
	srv, conns := countConns(t, func(w http.ResponseWriter, r *http.Request) {
		// Hold each batch until all of it is in flight, so the first batch really needs n connections.
		mu.Lock()
		arrived++
		g := gate
		if arrived == n {
			close(gate)
			arrived, gate = 0, make(chan struct{})
		}
		mu.Unlock()
		<-g
		fmt.Fprint(w, `{"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}]}`)
	})
	o := &OpenAI{BaseURL: srv.URL, Model: "gpt-4o"}
	batch := func() {
		var wg sync.WaitGroup
		for i := 0; i < n; i++ {
			wg.Add(1)
			go func() {
				defer wg.Done()
				if _, err := o.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}}); err != nil {
					t.Error(err)
				}
			}()
		}
		wg.Wait()
	}
	batch()
	first := conns.Load()
	if first != n {
		t.Fatalf("first batch opened %d connections, want %d", first, n)
	}
	batch()
	if conns.Load() != first {
		t.Fatalf("second batch opened %d new connections", conns.Load()-first)
	}
}

// A stream read up to message_stop, with the server's tail still unread, gives its connection back.
func TestStreamConnectionIsReused(t *testing.T) {
	srv, conns := countConns(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/event-stream")
		fmt.Fprint(w, "data: {\"type\":\"message_start\",\"message\":{\"model\":\"m\"}}\n\n")
		fmt.Fprint(w, "data: {\"type\":\"content_block_start\",\"index\":0,\"content_block\":{\"type\":\"text\",\"text\":\"ok\"}}\n\n")
		fmt.Fprint(w, "data: {\"type\":\"message_delta\",\"delta\":{\"stop_reason\":\"end_turn\"}}\n\n")
		fmt.Fprint(w, "data: {\"type\":\"message_stop\"}\n\n")
		w.(http.Flusher).Flush()
		time.Sleep(30 * time.Millisecond) // the reader has stopped at message_stop before the tail arrives
		fmt.Fprint(w, ": trailing comment the reader never looks at\n\n")
	})
	a := &Anthropic{BaseURL: srv.URL, Model: "claude-sonnet-4-5"}
	for i := 0; i < 3; i++ {
		res, err := a.Chat(context.Background(), Request{Messages: []Message{{Role: "user", Content: "hi"}}, OnDelta: func(string) {}})
		if err != nil || res.Message.Content != "ok" {
			t.Fatalf("chat: %v %+v", err, res)
		}
	}
	if n := conns.Load(); n != 1 {
		t.Fatalf("%d connections for 3 sequential streams", n)
	}
}
