package api

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Request timing (T-92). Every API request is timed. Slow ones (CADORA_SLOW_REQUEST, default 3s) are
// logged with path, status, time, cache hit or miss, how many requests were in flight and how long
// all operations queued across the database pool meanwhile, plus what the handler noted (the overview's per-segment
// times). A request still running after CADORA_STALL_REQUEST (default 15s, the app's "加载失败" limit)
// is logged while it runs, so a hang shows up even if it never finishes. GET /api/v1/debug/requests
// returns the per-route counters and the recent slow requests.
const (
	defaultSlowRequest  = 3 * time.Second
	defaultStallRequest = 15 * time.Second
	slowKept            = 100 // recent slow requests kept for /debug/requests
)

type traceKey struct{}

// reqTrace is what a handler adds to its request's timing record.
type reqTrace struct {
	mu     sync.Mutex
	cache  string // "hit", "miss" or "" (no cache on this route)
	detail string
}

// noteCache records whether the request was served from a cache.
func noteCache(r *http.Request, hit bool) {
	if t, _ := r.Context().Value(traceKey{}).(*reqTrace); t != nil {
		t.mu.Lock()
		t.cache = map[bool]string{true: "hit", false: "miss"}[hit]
		t.mu.Unlock()
	}
}

// noteDetail adds a short note (what took the time) to the request's timing record.
func noteDetail(r *http.Request, detail string) {
	if t, _ := r.Context().Value(traceKey{}).(*reqTrace); t != nil {
		t.mu.Lock()
		t.detail = detail
		t.mu.Unlock()
	}
}

// slowRequest is one logged slow (or stalled) request.
type slowRequest struct {
	At       time.Time `json:"at"`
	Method   string    `json:"method"`
	Path     string    `json:"path"`
	Route    string    `json:"route"`
	Status   int       `json:"status"` // 0 while it is still running
	Ms       float64   `json:"ms"`
	Cache    string    `json:"cache,omitempty"`
	InFlight int64     `json:"inFlight"` // API requests running when it started
	DBWaitMs float64   `json:"dbWaitMs"` // pool-wide cumulative wait counter delta over the request window
	Detail   string    `json:"detail,omitempty"`
	Running  bool      `json:"running,omitempty"` // logged by the stall watchdog, not finished yet
}

// routeStats counts one route's requests.
type routeStats struct {
	Count  int64   `json:"count"`
	Slow   int64   `json:"slow"`
	Hits   int64   `json:"cacheHits"`
	Misses int64   `json:"cacheMisses"`
	MaxMs  float64 `json:"maxMs"`
	SumMs  float64 `json:"-"`
	AvgMs  float64 `json:"avgMs"`
}

type requestMetrics struct {
	slow, stall time.Duration
	dbWait      func() time.Duration // total time spent waiting for a database connection so far
	inFlight    atomic.Int64

	mu     sync.Mutex
	routes map[string]*routeStats
	recent []slowRequest
}

func newRequestMetrics(slow, stall time.Duration, dbWait func() time.Duration) *requestMetrics {
	if slow <= 0 {
		slow = defaultSlowRequest
	}
	if stall <= 0 {
		stall = defaultStallRequest
	}
	if dbWait == nil {
		dbWait = func() time.Duration { return 0 }
	}
	return &requestMetrics{slow: slow, stall: stall, dbWait: dbWait, routes: map[string]*routeStats{}}
}

type statusWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusWriter) WriteHeader(code int) {
	if w.status == 0 {
		w.status = code
	}
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = http.StatusOK
	}
	return w.ResponseWriter.Write(b)
}

func (w *statusWriter) Flush() {
	if f, ok := w.ResponseWriter.(http.Flusher); ok {
		f.Flush()
	}
}

func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

// wrap times API requests (not the event stream, which stays open by design, nor static files).
func (m *requestMetrics) wrap(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/api/v1/events" {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		inFlight := m.inFlight.Add(1)
		defer m.inFlight.Add(-1)
		waitBefore := m.dbWait()
		tr := &reqTrace{}
		r = r.WithContext(context.WithValue(r.Context(), traceKey{}, tr))
		sw := &statusWriter{ResponseWriter: w}

		var finished atomic.Bool
		watchdog := time.AfterFunc(m.stall, func() {
			if finished.Load() {
				return
			}
			rec := m.record(r, tr, 0, time.Since(start), inFlight, m.dbWait()-waitBefore)
			rec.Running = true
			m.keep(rec)
			log.Printf("request stalled: %s still running after %s (in flight %d, db wait %.0fms across the pool) %s",
				rec.Method+" "+rec.Path, m.stall, rec.InFlight, rec.DBWaitMs, rec.Detail)
		})
		defer func() {
			finished.Store(true)
			watchdog.Stop()
			d := time.Since(start)
			status := sw.status
			if status == 0 {
				status = http.StatusOK
			}
			rec := m.record(r, tr, status, d, inFlight, m.dbWait()-waitBefore)
			m.count(rec, d >= m.slow)
			if d >= m.slow {
				m.keep(rec)
				log.Printf("slow request: %s %d %.0fms cache=%s route=%q (in flight %d, db wait %.0fms across the pool) %s",
					rec.Method+" "+rec.Path, rec.Status, rec.Ms, cacheLabel(rec.Cache), rec.Route, rec.InFlight, rec.DBWaitMs, rec.Detail)
			}
		}()
		next.ServeHTTP(&timingWriter{statusWriter: sw, start: start, trace: tr}, r)
	})
}

// timingWriter adds a Server-Timing header (server time and cache hit/miss) before the head goes out.
type timingWriter struct {
	*statusWriter
	start time.Time
	trace *reqTrace
	sent  bool
}

func (w *timingWriter) WriteHeader(code int) {
	if !w.sent {
		w.sent = true
		w.trace.mu.Lock()
		cache := w.trace.cache
		w.trace.mu.Unlock()
		v := fmt.Sprintf("app;dur=%.1f", float64(time.Since(w.start).Microseconds())/1000)
		if cache != "" {
			v += ", cache;desc=" + cache
		}
		w.Header().Set("Server-Timing", v)
	}
	w.statusWriter.WriteHeader(code)
}

func (w *timingWriter) Write(b []byte) (int, error) {
	if !w.sent {
		w.WriteHeader(http.StatusOK)
	}
	return w.statusWriter.Write(b)
}

func (m *requestMetrics) record(r *http.Request, tr *reqTrace, status int, d time.Duration, inFlight int64, dbWait time.Duration) slowRequest {
	tr.mu.Lock()
	defer tr.mu.Unlock()
	route := r.Pattern
	if route == "" {
		route = r.Method + " " + r.URL.Path
	}
	path := r.URL.Path
	if r.URL.RawQuery != "" {
		path += "?" + r.URL.RawQuery
	}
	return slowRequest{At: time.Now().UTC(), Method: r.Method, Path: path, Route: route, Status: status,
		Ms: float64(d.Microseconds()) / 1000, Cache: tr.cache, InFlight: inFlight,
		DBWaitMs: float64(dbWait.Microseconds()) / 1000, Detail: tr.detail}
}

func (m *requestMetrics) count(rec slowRequest, slow bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	st := m.routes[rec.Route]
	if st == nil {
		st = &routeStats{}
		m.routes[rec.Route] = st
	}
	st.Count++
	st.SumMs += rec.Ms
	st.MaxMs = max(st.MaxMs, rec.Ms)
	if slow {
		st.Slow++
	}
	switch rec.Cache {
	case "hit":
		st.Hits++
	case "miss":
		st.Misses++
	}
}

func (m *requestMetrics) keep(rec slowRequest) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.recent = append(m.recent, rec)
	if len(m.recent) > slowKept {
		m.recent = m.recent[len(m.recent)-slowKept:]
	}
}

// snapshot is GET /api/v1/debug/requests.
func (m *requestMetrics) snapshot() map[string]any {
	m.mu.Lock()
	defer m.mu.Unlock()
	routes := map[string]routeStats{}
	for k, st := range m.routes {
		c := *st
		if c.Count > 0 {
			c.AvgMs = c.SumMs / float64(c.Count)
		}
		routes[k] = c
	}
	recent := append([]slowRequest{}, m.recent...)
	sort.SliceStable(recent, func(i, j int) bool { return recent[i].At.After(recent[j].At) })
	return map[string]any{
		"dbWaitMsScope": "pool-wide cumulative wait counter delta over the request window",
		"slowAfterMs":   m.slow.Milliseconds(),
		"stallAfterMs":  m.stall.Milliseconds(),
		"inFlight":      m.inFlight.Load(),
		"routes":        routes,
		"slow":          recent,
	}
}

func cacheLabel(c string) string {
	if c == "" {
		return "none"
	}
	return c
}
