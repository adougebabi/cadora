package api

import (
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

type fakeClock struct{ t time.Time }

func (f *fakeClock) now() time.Time { return f.t }

func countingSource(name string, calls *atomic.Int32, err error) overviewSource {
	return overviewSource{name, func(p string) (any, error) {
		calls.Add(1)
		if err != nil {
			return nil, err
		}
		return []string{name + ":" + p}, nil
	}}
}

func TestOverviewCacheHitWithinTTL(t *testing.T) {
	var a, b atomic.Int32
	c := newOverviewCache(defaultCacheTTL, countingSource("a", &a, nil), countingSource("b", &b, nil))
	clk := &fakeClock{t: time.Unix(1000, 0)}
	c.cache.now = clk.now

	first := c.get("p1")
	if first.Cached || a.Load() != 1 || b.Load() != 1 {
		t.Fatalf("first: cached=%v calls=%d,%d", first.Cached, a.Load(), b.Load())
	}
	clk.t = clk.t.Add(900 * time.Millisecond) // same second
	second := c.get("p1")
	if !second.Cached || a.Load() != 1 || b.Load() != 1 {
		t.Fatalf("second: cached=%v calls=%d,%d", second.Cached, a.Load(), b.Load())
	}
	if first.Cached {
		t.Fatal("serving from cache changed the first response")
	}
	// Another project is its own entry.
	if c.get("p2").Cached || a.Load() != 2 {
		t.Fatalf("other project hit the cache, calls=%d", a.Load())
	}
	// After the TTL it reads again.
	clk.t = clk.t.Add(defaultCacheTTL)
	if c.get("p1").Cached || a.Load() != 3 {
		t.Fatalf("expired entry served, calls=%d", a.Load())
	}
}

func TestOverviewConcurrentRequestsShareOneRead(t *testing.T) {
	var calls atomic.Int32
	release := make(chan struct{})
	slow := overviewSource{"slow", func(string) (any, error) {
		calls.Add(1)
		<-release
		return 1, nil
	}}
	c := newOverviewCache(defaultCacheTTL, slow)
	var wg sync.WaitGroup
	for range 5 {
		wg.Add(1)
		go func() { defer wg.Done(); c.get("p") }()
	}
	time.Sleep(20 * time.Millisecond)
	close(release)
	wg.Wait()
	if calls.Load() != 1 {
		t.Fatalf("source read %d times", calls.Load())
	}
}

func TestOverviewSegmentFailureIsMarked(t *testing.T) {
	var ok1, bad, ok2 atomic.Int32
	c := newOverviewCache(defaultCacheTTL,
		countingSource("spaces", &ok1, nil),
		countingSource("tasks", &bad, errors.New("database is locked")),
		countingSource("inbox", &ok2, nil),
		overviewSource{"spend", func(string) (any, error) { panic("boom") }},
	)
	got := c.get("p")
	if s := got.Segments["tasks"]; s.Error == nil || s.Error.Code != "INTERNAL" || s.Data != nil {
		t.Fatalf("tasks = %+v", s)
	}
	if s := got.Segments["spend"]; s.Error == nil || s.Data != nil {
		t.Fatalf("spend (panicked) = %+v", s)
	}
	for _, name := range []string{"spaces", "inbox"} {
		if s := got.Segments[name]; s.Error != nil || s.Data == nil {
			t.Fatalf("%s = %+v", name, s)
		}
	}
}

func TestOverviewParallelReads(t *testing.T) {
	sleep := func(name string) overviewSource {
		return overviewSource{name, func(string) (any, error) { time.Sleep(100 * time.Millisecond); return name, nil }}
	}
	c := newOverviewCache(defaultCacheTTL, sleep("a"), sleep("b"), sleep("c"), sleep("d"))
	got := c.get("p")
	if got.Ms >= 300 {
		t.Fatalf("reads look serial: %.1fms", got.Ms)
	}
	for name, s := range got.Segments {
		if s.Ms < 90 {
			t.Fatalf("%s ms = %.1f", name, s.Ms)
		}
	}
}
