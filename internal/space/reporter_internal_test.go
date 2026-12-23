package space

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"cadora/internal/store"
)

type reporterTransport func(*http.Request) *http.Response

func (f reporterTransport) RoundTrip(req *http.Request) (*http.Response, error) { return f(req), nil }

// The last flush before a run's result waits for a batch the ticker still has in flight: the control plane
// drops log lines that arrive after the run has ended, so they must not overtake each other (the rework
// log once kept only its last line when the server was slow).
func TestReporterLastFlushWaitsForBatchInFlight(t *testing.T) {
	var mu sync.Mutex
	var got []string
	first, release := make(chan struct{}), make(chan struct{})
	calls := 0
	n := &Node{Cfg: &Config{Server: "http://control"}, Log: log.New(io.Discard, "", 0),
		HTTP: &http.Client{Transport: reporterTransport(func(req *http.Request) *http.Response {
			var evs []store.RunEvent
			json.NewDecoder(req.Body).Decode(&evs)
			mu.Lock()
			calls++
			slow := calls == 1
			mu.Unlock()
			if slow {
				close(first)
				<-release // the server is slow with the ticker's batch
			}
			mu.Lock()
			for _, e := range evs {
				got = append(got, e.Text)
			}
			mu.Unlock()
			rec := httptest.NewRecorder()
			rec.WriteString(`{}`)
			return rec.Result()
		})}}
	rep := newReporter(n, "R-1", func() {})
	rep.log("复用工作目录 R-0")
	go rep.flush(context.Background()) // the ticker's report
	<-first
	rep.log("完成前检查通过")
	done := make(chan struct{})
	go func() {
		rep.stop()
		rep.flush(context.Background()) // the last one, right before the result
		close(done)
	}()
	select {
	case <-done:
		t.Fatal("last flush finished while an earlier batch was still in flight")
	case <-time.After(100 * time.Millisecond):
	}
	close(release)
	<-done
	mu.Lock()
	defer mu.Unlock()
	if len(got) != 2 || got[0] != "复用工作目录 R-0" || got[1] != "完成前检查通过" {
		t.Fatalf("log lines reached the control plane as %q", got)
	}
}
