package api

import (
	"context"
	"errors"
	"fmt"
	"log"
	"sort"
	"strings"
	"sync"
	"time"

	"cadora/internal/store"
)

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

// overviewCache builds summaries by reading every source in parallel and keeps each in a readCache:
// reused until a write commits or the TTL passes, and concurrent requests for a project share one build.
type overviewCache struct {
	sources []overviewSource
	cache   *readCache
}

func newOverviewCache(ttl time.Duration, sources ...overviewSource) *overviewCache {
	return &overviewCache{sources: sources, cache: newReadCache(ttl, nil)}
}

// get returns the project's summary, from the cache when a fresh one (or one being built) exists.
func (c *overviewCache) get(projectID string) *overview {
	v, hit, _ := c.cache.get(projectID, func() (any, error) { return c.build(projectID), nil })
	sum, _ := v.(*overview)
	if sum == nil { // a build cannot fail; only a panic gets here
		sum = &overview{Project: projectID, GeneratedAt: time.Now().UTC(), Segments: map[string]*overviewSegment{}}
	}
	if !hit {
		return sum
	}
	out := *sum
	out.Cached = true
	return &out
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

// timings is a one-line account of where a summary's time went, for the slow-request log.
func (o *overview) timings() string {
	names := make([]string, 0, len(o.Segments))
	for name := range o.Segments {
		names = append(names, name)
	}
	sort.Strings(names)
	parts := make([]string, 0, len(names))
	for _, name := range names {
		parts = append(parts, fmt.Sprintf("%s=%.0fms", name, o.Segments[name].Ms))
	}
	return fmt.Sprintf("overview %.0fms: %s", o.Ms, strings.Join(parts, " "))
}

func msSince(t time.Time) float64 {
	return float64(time.Since(t).Microseconds()) / 1000
}

// overviewSources are the first-screen reads, each the same call (and so the same JSON) as its own endpoint:
// spaces = GET /spaces, tasks = GET /projects/{p}/tasks, spend = GET /projects/{p}/spend, inbox = GET /inbox.
func (s *Server) overviewSources() []overviewSource {
	return []overviewSource{
		{"spaces", func(p string) (any, error) {
			return s.Store.ReadDB(context.Background(), "overview.spaces", p).Spaces()
		}},
		{"tasks", func(p string) (any, error) {
			read := s.Store.ReadDB(context.Background(), "overview.tasks", p)
			if _, err := read.Project(p); err != nil {
				return nil, err
			}
			return read.Tasks(p)
		}},
		{"spend", func(p string) (any, error) {
			return s.Store.ReadDB(context.Background(), "overview.spend", p).SpendToday(p)
		}},
		{"inbox", func(p string) (any, error) {
			return s.Store.ReadDB(context.Background(), "overview.inbox", p).Inbox()
		}},
	}
}
