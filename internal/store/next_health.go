package store

import (
	"errors"
	"sync"
)

// DispatchFailAfter is how many /space/v1/next requests in a row must fail before a space's
// dispatch counts as abnormal. A long poll that ends with 204 (nothing to do) is a success.
var DispatchFailAfter = 3

// DispatchHealth is what the control plane last answered a space on /space/v1/next. It lives in
// memory on purpose: the failures it tracks are often the database itself, and /healthz stays the
// liveness check. After a restart nothing is known yet (LastOK and LastErrorAt are 0).
type DispatchHealth struct {
	LastOK      int64  // ms; the last /next that answered normally (a run, a nudge, or 204)
	LastError   string // the last /next failure, as sent to the space
	LastStatus  int    // its HTTP status
	LastErrorAt int64  // ms
	Failures    int    // consecutive failures since LastOK
}

// Abnormal reports whether the space keeps failing to take work.
func (h DispatchHealth) Abnormal() bool { return h.Failures >= DispatchFailAfter }

type nextBook struct {
	mu     sync.Mutex
	spaces map[string]DispatchHealth
}

// RecordNext notes how a space's /next request ended: err nil is a success (including an empty
// long poll), anything else a failed attempt to take work.
func (s *Store) RecordNext(spaceID string, err error) {
	b := &s.nextHealth
	now := s.now()
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.spaces == nil {
		b.spaces = map[string]DispatchHealth{}
	}
	h := b.spaces[spaceID]
	if err == nil {
		h.LastOK, h.Failures = now, 0
	} else {
		h.Failures++
		h.LastError, h.LastErrorAt, h.LastStatus = err.Error(), now, 500
		var se *Error
		if errors.As(err, &se) && se.Status != 0 {
			h.LastStatus = se.Status
		}
	}
	b.spaces[spaceID] = h
}

// Dispatch returns a space's /next record (zero when nothing is known since the server started).
func (s *Store) Dispatch(spaceID string) DispatchHealth {
	b := &s.nextHealth
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.spaces[spaceID]
}
