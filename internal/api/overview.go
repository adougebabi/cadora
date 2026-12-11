package api

import (
	"errors"
	"log"
	"sync"
	"time"

	"cadora/internal/store"
)

// overviewTTL is how long a first-screen summary is reused: long enough to absorb a page's burst of
// requests, short enough that nobody notices it is not live (writes also publish events that refetch).
const overviewTTL = 1500 * time.Millisecond

// overviewSegment is one part of the first-screen summary. Data has the same shape the segment's own
// endpoint returns; Error is set instead when that part could not be read, so the rest still shows.
type overviewSegment struct {
	Data  any          `json:"data"`
	Error *store.Error `json:"error,omitempty"`
	Ms    float64      `json:"ms"` // time spent reading this segment
}

// overview is the summary GET /api/v1/projects/{p}/overview returns.
type overview struct {
	Project     string                      `json:"project"`
	GeneratedAt time.Time                   `json:"generatedAt"`
	Cached      bool                        `json:"cached"` // served from the short-lived cache, no new reads
	Ms          float64                     `json:"ms"`     // wall time of the whole (parallel) read
	Segments    map[string]*overviewSegment `json:"segments"`
}

// overviewSource reads one segment for a project.
type overviewSource struct {
	name string
	read func(projectID string) (any, error)
}

// overviewCache builds summaries by reading every source in parallel and keeps each for ttl.
// Concurrent requests for the same project share one build.
type overviewCache struct {
	sources []overviewSource
	ttl     time.Duration
	now     func() time.Time

	mu      sync.Mutex
	entries map[string]*overviewEntry
}

type overviewEntry struct {
	done    chan struct{}
	at      time.Time
	summary *overview
}

func newOverviewCache(ttl time.Duration, sources ...overviewSource) *overviewCache {
	return &overviewCache{sources: sources, ttl: ttl, now: time.Now, entries: map[string]*overviewEntry{}}
}

// get returns the project's summary, from the cache when a fresh one (or one being built) exists.
func (c *overviewCache) get(projectID string) *overview {
	c.mu.Lock()
	now := c.now()
	for k, e := range c.entries { // drop expired entries so the map stays small
		if e.summary != nil && now.Sub(e.at) >= c.ttl {
			delete(c.entries, k)
		}
	}
	if e, hit := c.entries[projectID]; hit {
		c.mu.Unlock()
		<-e.done
		out := *e.summary
		out.Cached = true
		return &out
	}
	e := &overviewEntry{done: make(chan struct{})}
	c.entries[projectID] = e
	c.mu.Unlock()

	sum := c.build(projectID)
	c.mu.Lock()
	e.summary, e.at = sum, c.now()
	c.mu.Unlock()
	close(e.done)
	return sum
}

func (c *overviewCache) build(projectID string) *overview {
	start := time.Now()
	segs := make([]*overviewSegment, len(c.sources))
	var wg sync.WaitGroup
	for i, src := range c.sources {
		wg.Add(1)
		go func() {
			defer wg.Done()
			segs[i] = readSegment(src, projectID)
		}()
	}
	wg.Wait()
	out := &overview{Project: projectID, GeneratedAt: start.UTC(), Ms: msSince(start), Segments: map[string]*overviewSegment{}}
	for i, src := range c.sources {
		out.Segments[src.name] = segs[i]
	}
	return out
}

// readSegment reads one source; an error or panic becomes the segment's error mark, never the whole response's.
func readSegment(src overviewSource, projectID string) (seg *overviewSegment) {
	start := time.Now()
	defer func() {
		if p := recover(); p != nil {
			log.Printf("overview %s: panic: %v", src.name, p)
			seg = &overviewSegment{Error: &store.Error{Status: 500, Code: "INTERNAL", Message: "internal error"}}
		}
		seg.Ms = msSince(start)
	}()
	data, err := src.read(projectID)
	if err != nil {
		return &overviewSegment{Error: segmentError(src.name, err)}
	}
	return &overviewSegment{Data: data}
}

func segmentError(name string, err error) *store.Error {
	var se *store.Error
	if errors.As(err, &se) {
		return se
	}
	log.Printf("overview %s: %v", name, err)
	return &store.Error{Status: 500, Code: "INTERNAL", Message: "internal error"}
}

func msSince(t time.Time) float64 {
	return float64(time.Since(t).Microseconds()) / 1000
}

// overviewSources are the first-screen reads, each the same call (and so the same JSON) as its own endpoint:
// spaces = GET /spaces, tasks = GET /projects/{p}/tasks, spend = GET /projects/{p}/spend, inbox = GET /inbox.
func (s *Server) overviewSources() []overviewSource {
	return []overviewSource{
		{"spaces", func(string) (any, error) { return s.Store.Spaces() }},
		{"tasks", func(p string) (any, error) {
			if _, err := s.Store.Project(p); err != nil {
				return nil, err
			}
			return s.Store.Tasks(p)
		}},
		{"spend", func(p string) (any, error) { return s.Store.SpendToday(p) }},
		{"inbox", func(string) (any, error) { return s.Store.Inbox() }},
	}
}
