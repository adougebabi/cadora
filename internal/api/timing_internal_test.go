package api

import (
	"bytes"
	"errors"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestReadCacheEndsOnWriteAndTTL(t *testing.T) {
	var gen atomic.Uint64
	var reads atomic.Int32
	c := newReadCache(10*time.Second, gen.Load)
	clk := &fakeClock{t: time.Unix(1000, 0)}
	c.now = clk.now
	read := func() (any, error) { return reads.Add(1), nil }

	if v, hit, _ := c.get("k", read); hit || v != int32(1) {
		t.Fatalf("first = %v %v", v, hit)
	}
	if v, hit, _ := c.get("k", read); !hit || v != int32(1) {
		t.Fatalf("repeat = %v %v", v, hit)
	}
	gen.Add(1) // a write committed
	if v, hit, _ := c.get("k", read); hit || v != int32(2) {
		t.Fatalf("after write = %v %v", v, hit)
	}
	clk.t = clk.t.Add(10 * time.Second)
	if v, hit, _ := c.get("k", read); hit || v != int32(3) {
		t.Fatalf("after ttl = %v %v", v, hit)
	}
	// Errors are not kept.
	boom := errors.New("boom")
	if _, _, err := c.get("e", func() (any, error) { return nil, boom }); err != boom {
		t.Fatal(err)
	}
	if v, hit, err := c.get("e", read); hit || err != nil || v != int32(4) {
		t.Fatalf("after error = %v %v %v", v, hit, err)
	}
	// Off: every call reads.
	off := newReadCache(-1, gen.Load)
	off.get("k", read)
	if _, hit, _ := off.get("k", read); hit {
		t.Fatal("disabled cache hit")
	}
}

func TestReadCachePanicReleasesWaiters(t *testing.T) {
	c := newReadCache(time.Minute, nil)
	func() {
		defer func() { recover() }()
		c.get("k", func() (any, error) { panic("boom") })
	}()
	if v, hit, err := c.get("k", func() (any, error) { return 1, nil }); hit || err != nil || v != 1 {
		t.Fatalf("after panic = %v %v %v", v, hit, err)
	}
}

func TestSlowAndStalledRequestsAreLogged(t *testing.T) {
	var buf bytes.Buffer
	orig := log.Writer()
	log.SetOutput(&buf)
	defer log.SetOutput(orig)
	m := newRequestMetrics(10*time.Millisecond, 20*time.Millisecond, nil)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/projects/{p}/overview", func(w http.ResponseWriter, r *http.Request) {
		noteCache(r, false)
		noteDetail(r, "overview 300ms: tasks=300ms")
		time.Sleep(300 * time.Millisecond)
		w.Write([]byte("{}"))
	})
	mux.HandleFunc("GET /api/v1/fast", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("{}")) })
	h := m.wrap(mux)
	for _, p := range []string{"/api/v1/projects/cadora/overview", "/api/v1/fast"} {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, httptest.NewRequest("GET", p, nil))
		if !strings.HasPrefix(rec.Header().Get("Server-Timing"), "app;dur=") {
			t.Fatalf("%s Server-Timing = %q", p, rec.Header().Get("Server-Timing"))
		}
	}
	out := buf.String()
	if !strings.Contains(out, "request stalled: GET /api/v1/projects/cadora/overview still running") {
		t.Fatalf("no stall line:\n%s", out)
	}
	if !strings.Contains(out, "slow request: GET /api/v1/projects/cadora/overview 200") || !strings.Contains(out, "cache=miss") ||
		!strings.Contains(out, `route="GET /api/v1/projects/{p}/overview"`) || !strings.Contains(out, "tasks=300ms") {
		t.Fatalf("slow line incomplete:\n%s", out)
	}
	if strings.Contains(out, "/api/v1/fast") {
		t.Fatalf("fast request logged:\n%s", out)
	}
	snap := m.snapshot()
	if slow := snap["slow"].([]slowRequest); len(slow) != 2 || slow[0].Running == slow[1].Running {
		t.Fatalf("recent slow = %+v", slow)
	}
}
