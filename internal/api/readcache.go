package api

import (
	"errors"
	"sync"
	"time"
)

// defaultCacheTTL bounds how long a cached read is reused when nothing is written. Any committed write
// ends it sooner (see readCache), so the TTL only limits how stale time-derived fields (stalled runs,
// "resets in N minutes") can get. Set with CADORA_READ_CACHE_TTL; 0 or a negative value turns caching off.
const defaultCacheTTL = 10 * time.Second

// readCache keeps answers of expensive reads per key. An answer is reused while it is younger than ttl
// and no write has committed since its read began (gen unchanged); concurrent requests for the same
// key share one read.
type readCache struct {
	ttl time.Duration
	gen func() uint64
	now func() time.Time

	mu      sync.Mutex
	entries map[string]*readEntry
}

type readEntry struct {
	done chan struct{}
	gen  uint64
	at   time.Time
	val  any
	err  error
}

func newReadCache(ttl time.Duration, gen func() uint64) *readCache {
	if gen == nil {
		gen = func() uint64 { return 0 }
	}
	return &readCache{ttl: ttl, gen: gen, now: time.Now, entries: map[string]*readEntry{}}
}

// get returns key's answer and whether it came from the cache (or a read another request started).
func (c *readCache) get(key string, read func() (any, error)) (any, bool, error) {
	if c.ttl <= 0 {
		v, err := read()
		return v, false, err
	}
	c.mu.Lock()
	now, gen := c.now(), c.gen()
	for k, e := range c.entries { // drop finished entries that can no longer be served
		if !e.at.IsZero() && !c.fresh(e, now, gen) {
			delete(c.entries, k)
		}
	}
	// Join a finished fresh answer, or a read still running that began after the last write.
	if e, ok := c.entries[key]; ok && e.gen == gen {
		c.mu.Unlock()
		<-e.done
		return e.val, true, e.err
	}
	e := &readEntry{done: make(chan struct{}), gen: gen}
	c.entries[key] = e
	c.mu.Unlock()

	finished := false
	defer func() {
		c.mu.Lock()
		e.at = c.now()
		// Errors (and panics) reach requests already waiting, never later ones.
		if (!finished || e.err != nil) && c.entries[key] == e {
			delete(c.entries, key)
		}
		if !finished {
			e.err = errReadPanicked
		}
		c.mu.Unlock()
		close(e.done)
	}()
	e.val, e.err = read()
	finished = true
	return e.val, false, e.err
}

var errReadPanicked = errors.New("cached read panicked")

// fresh: young enough, and no write committed since the read began.
func (c *readCache) fresh(e *readEntry, now time.Time, gen uint64) bool {
	return e.gen == gen && now.Sub(e.at) < c.ttl
}
