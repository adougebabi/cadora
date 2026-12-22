package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"hash/maphash"
	"log"
	"sort"
	"sync"
	"time"

	"modernc.org/sqlite"
	sqlite3 "modernc.org/sqlite/lib"
)

const (
	dbSlowAfter      = 100 * time.Millisecond
	dbWaitAlertAfter = 250 * time.Millisecond
	dbStallAfter     = 3 * time.Second
	dbAlertCount     = 3
	dbAlertWindow    = 30 * time.Second
	dbWindow         = 30 * time.Second
	dbMaxSeries      = 512
	dbMaxActive      = 256
	dbRecentCount    = 128
	dbLogSlowCount   = 8
)

// writeMutex preserves write serialization and lets an abandoned poll leave the queue.
type writeMutex struct {
	once sync.Once
	gate chan struct{}
}

func (m *writeMutex) lock(ctx context.Context) error {
	m.once.Do(func() { m.gate = make(chan struct{}, 1) })
	select {
	case m.gate <- struct{}{}:
		return nil
	case <-ctx.Done():
		return ctx.Err()
	}
}

func (m *writeMutex) unlock() { <-m.gate }

type dbTarget struct {
	Operation string `json:"operation"`
	Space     string `json:"space,omitempty"`
	Resource  string `json:"resource,omitempty"`
}

type dbSeriesKey struct {
	Operation string `json:"operation"`
	Space     string `json:"space,omitempty"`
	Stage     string `json:"stage"`
	Result    string `json:"result"`
}

type dbSample struct {
	dbTarget
	ID      uint64    `json:"id"` // shared by spans for the same connection or write
	Stage   string    `json:"stage"`
	At      time.Time `json:"startedAt"`
	Ms      float64   `json:"ms"`
	Result  string    `json:"result"`
	Running bool      `json:"running,omitempty"`
}

type dbSeries struct {
	dbSeriesKey
	Count   uint64  `json:"count"`
	TotalMs float64 `json:"totalMs"`
	MaxMs   float64 `json:"maxMs"`
}

type dbWindowSeries struct {
	start  time.Time
	series map[dbSeriesKey]dbSeries
}

type dbAlert struct {
	dbSeriesKey
	Since time.Time `json:"since"`
}

type dbAlertState struct {
	bad, good int
	firstBad  time.Time
	lastBad   time.Time
	since     time.Time
}

type dbAlertChange struct {
	dbAlert
	active bool
	sample dbSample
}

type dbTiming struct {
	authSeed         maphash.Seed
	authSpaces       map[string]string
	mu               sync.Mutex
	seq              uint64
	active           map[uint64]dbSample
	series           map[dbSeriesKey]dbSeries
	window, previous dbWindowSeries
	alerts           map[dbSeriesKey]dbAlertState
	recent           [dbRecentCount]dbSample
	nextRecent       uint64
	droppedSeries    uint64
	droppedActive    uint64
	changes          []dbAlertChange
	logged           uint64
	stop             chan struct{}
	stopOnce         sync.Once
}

func newDBTiming() *dbTiming {
	return &dbTiming{
		authSeed: maphash.MakeSeed(), authSpaces: make(map[string]string),
		active: make(map[uint64]dbSample), series: make(map[dbSeriesKey]dbSeries),
		alerts: make(map[dbSeriesKey]dbAlertState), stop: make(chan struct{}),
	}
}

// An opaque process-local alias lets us group auth waits before SQLite can identify a
// space. A previous successful lookup supplies the real space ID for later polls.
func (d *dbTiming) authAlias(token string) string {
	return fmt.Sprintf("auth:%016x", maphash.String(d.authSeed, token))
}

func (d *dbTiming) resolveSpace(space string) string {
	if id := d.authSpaces[space]; id != "" {
		return id
	}
	return space
}

func (d *dbTiming) rememberSpace(alias, space string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if _, known := d.authSpaces[alias]; !known && len(d.authSpaces) >= dbMaxActive {
		for key := range d.authSpaces {
			delete(d.authSpaces, key)
			break
		}
	}
	d.authSpaces[alias] = space
}

func (s *Store) NoteNextPoll(space, result string) {
	trace := s.dbTrace("/next", space, "")
	trace.start("poll").result(result)
}

type dbTrace struct {
	timing     *dbTiming
	target     dbTarget
	holdResult string
	id         uint64
}

type dbSpan struct {
	trace  *dbTrace
	handle uint64
	start  dbSample
}

func (s *Store) dbTrace(operation, space, resource string) dbTrace {
	// Resource is a sample annotation. It is never an aggregation key.
	return dbTrace{timing: s.dbTiming, target: dbTarget{operation, space, resource[:min(len(resource), 120)]}}
}

func (t *dbTrace) start(stage string) dbSpan {
	return t.startAt(stage, time.Now())
}

func (t *dbTrace) startAt(stage string, at time.Time) dbSpan {
	sp := dbSpan{trace: t, start: dbSample{dbTarget: t.target, Stage: stage, At: at}}
	if d := t.timing; d != nil {
		d.mu.Lock()
		d.seq++
		sp.handle = d.seq
		if t.id == 0 {
			t.id = sp.handle
		}
		sp.start.ID = t.id
		if len(d.active) < dbMaxActive && (stage == "hold" || len(d.active) < dbMaxActive-2) {
			d.active[sp.handle] = sp.start
		} else {
			d.droppedActive++
		}
		d.mu.Unlock()
	}
	return sp
}

func (sp dbSpan) end(err error) {
	sp.result(dbResult(err))
}

func (sp dbSpan) result(result string) {
	sp.resultAt(result, time.Now())
}

func (sp dbSpan) resultAt(result string, now time.Time) {
	if d := sp.trace.timing; d != nil {
		sp.start.dbTarget = sp.trace.target
		sp.start.Result = result
		sp.start.Ms = dbMillis(now.Sub(sp.start.At))
		d.mu.Lock()
		delete(d.active, sp.handle)
		d.observe(sp.start, now)
		d.mu.Unlock()
	}
}

func dbMillis(d time.Duration) float64 { return float64(d) / float64(time.Millisecond) }

func dbResult(err error) string {
	if err == nil || errors.Is(err, sql.ErrNoRows) {
		return "ok"
	}
	var sqliteErr *sqlite.Error
	if errors.As(err, &sqliteErr) {
		switch sqliteErr.Code() & 0xff { // primary code, including extended BUSY/LOCKED codes
		case sqlite3.SQLITE_BUSY:
			return "sqlite_busy"
		case sqlite3.SQLITE_LOCKED:
			return "sqlite_locked"
		}
	}
	if errors.Is(err, context.Canceled) {
		return "client_canceled"
	}
	if errors.Is(err, context.DeadlineExceeded) {
		return "deadline"
	}
	return "error"
}

func addDBSeries(series map[dbSeriesKey]dbSeries, key dbSeriesKey, ms float64) bool {
	st, exists := series[key]
	if !exists && len(series) >= dbMaxSeries {
		return false
	}
	st.dbSeriesKey = key
	st.Count++
	st.TotalMs += ms
	st.MaxMs = max(st.MaxMs, ms)
	series[key] = st
	return true
}

func (d *dbTiming) advanceWindow(now time.Time) {
	start := now.Truncate(dbWindow)
	if !start.After(d.window.start) {
		return
	}
	d.previous = dbWindowSeries{}
	if start.Sub(d.window.start) == dbWindow {
		d.previous = d.window
	}
	d.window = dbWindowSeries{start, make(map[dbSeriesKey]dbSeries)}
}

func (d *dbTiming) observe(s dbSample, now time.Time) {
	key := dbSeriesKey{s.Operation, s.Space, s.Stage, s.Result}
	d.advanceWindow(now)
	if !addDBSeries(d.series, key, s.Ms) {
		d.droppedSeries++
	}
	addDBSeries(d.window.series, key, s.Ms)
	// Hold and transaction are rollups. Their errors are attributed to the underlying phase.
	if s.Stage != "hold" && s.Stage != "transaction" && s.Stage != "attempt" {
		result := key.Result
		switch {
		case s.Result == "sqlite_busy" || s.Result == "sqlite_locked":
			d.updateAlert(key, s, now, false)
		case result == "ok":
			d.recoverAlerts(key, s, "sqlite_busy", "sqlite_locked")
		}
		if cause := dbWaitCause(s.Stage); cause != "" {
			key.Result = cause
			if s.Ms >= dbMillis(dbWaitAlertAfter) {
				d.updateAlert(key, s, now, s.Ms >= dbMillis(dbStallAfter))
			} else if result == "ok" {
				d.recoverAlerts(key, s, cause)
			}
		}
	}
	if s.Ms >= dbMillis(dbSlowAfter) || s.Result == "sqlite_busy" || s.Result == "sqlite_locked" || s.Result == "error" {
		d.recent[d.nextRecent%dbRecentCount] = s
		d.nextRecent++
	}
}

func dbWaitCause(stage string) string {
	switch stage {
	case "acquire":
		return "pool_wait"
	case "store_mu":
		return "store_mu_wait"
	}
	return ""
}

func (d *dbTiming) updateAlert(key dbSeriesKey, sample dbSample, now time.Time, sustained bool) {
	st, exists := d.alerts[key]
	if !exists && len(d.alerts) >= dbMaxSeries {
		return
	}
	if st.since.IsZero() && now.Sub(st.firstBad) > dbAlertWindow {
		st.bad = 0
		st.firstBad = now
	}
	st.bad, st.good, st.lastBad = st.bad+1, 0, now
	if st.since.IsZero() && (sustained || st.bad >= dbAlertCount) {
		st.since = now
		d.alertChange(key, st.since, sample, true)
	}
	d.alerts[key] = st
}

func (d *dbTiming) recoverAlerts(key dbSeriesKey, sample dbSample, results ...string) {
	for _, result := range results {
		key.Result = result
		st, exists := d.alerts[key]
		if !exists {
			continue
		}
		// Healthy phases interleaved with repeated failures do not erase the failure streak.
		st.good++
		if st.good >= dbAlertCount {
			if !st.since.IsZero() {
				d.alertChange(key, st.since, sample, false)
			}
			delete(d.alerts, key)
		} else {
			d.alerts[key] = st
		}
	}
}

func (d *dbTiming) alertChange(key dbSeriesKey, since time.Time, sample dbSample, active bool) {
	if len(d.changes) < dbRecentCount {
		d.changes = append(d.changes, dbAlertChange{dbAlert{key, since}, active, sample})
	}
}

func (d *dbTiming) monitoring() {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case now := <-ticker.C:
			d.logWindow(now)
		case <-d.stop:
			return
		}
	}
}

func (d *dbTiming) logWindow(now time.Time) {
	d.mu.Lock()
	var running []dbSample
	for _, sample := range d.active {
		age := now.Sub(sample.At)
		if age < dbStallAfter {
			continue
		}
		sample.Ms, sample.Result, sample.Running = dbMillis(age), "running", true
		if cause := dbWaitCause(sample.Stage); cause != "" {
			key := dbSeriesKey{sample.Operation, sample.Space, sample.Stage, cause}
			d.updateAlert(key, sample, now, true)
		}
		sample.Space = d.resolveSpace(sample.Space)
		running = append(running, sample)
	}
	for key, st := range d.alerts {
		if st.since.IsZero() && now.Sub(st.lastBad) > dbAlertWindow {
			delete(d.alerts, key)
		}
	}
	changes := d.changes
	d.changes = nil
	for i := range changes {
		changes[i].sample.Space = d.resolveSpace(changes[i].sample.Space)
	}
	var recent []dbSample
	first := max(d.logged, d.nextRecent-min(d.nextRecent, dbLogSlowCount))
	for i := first; i < d.nextRecent; i++ {
		sample := d.recent[i%dbRecentCount]
		sample.Space = d.resolveSpace(sample.Space)
		recent = append(recent, sample)
	}
	skipped := first - d.logged
	d.logged = d.nextRecent
	d.mu.Unlock()
	sort.Slice(running, func(i, j int) bool {
		if (running[i].Stage == "hold") != (running[j].Stage == "hold") {
			return running[i].Stage == "hold"
		}
		return running[i].At.Before(running[j].At)
	})
	for _, change := range changes {
		status := "cleared"
		if change.active {
			status = "active"
		}
		log.Printf("db contention %s cause=%s %s", status, change.Result, change.sample)
	}
	for _, sample := range running[:min(len(running), dbLogSlowCount)] {
		log.Printf("db timing %s", sample)
	}
	for _, sample := range recent {
		log.Printf("db timing %s", sample)
	}
	if skipped > 0 {
		log.Printf("db timing omitted %d slow samples from this log interval", skipped)
	}
}

func (s dbSample) String() string {
	return fmt.Sprintf("id=%d operation=%q space=%q resource=%q stage=%s started=%s ms=%.2f result=%s",
		s.ID, s.Operation, s.Space, s.Resource, s.Stage, s.At.UTC().Format(time.RFC3339Nano), s.Ms, s.Result)
}

// DBTiming returns process-local diagnostics. It can be called without borrowing a connection.
func (s *Store) DBTiming() any {
	d := s.dbTiming
	if d == nil {
		return nil
	}
	d.mu.Lock()
	defer d.mu.Unlock()
	now := time.Now()
	d.advanceWindow(now)
	makeSeries := func(series map[dbSeriesKey]dbSeries) []dbSeries {
		out := make([]dbSeries, 0, len(series))
		for _, st := range series {
			st.Space = d.resolveSpace(st.Space)
			out = append(out, st)
		}
		return out
	}
	windows := []map[string]any{{"startedAt": d.window.start, "series": makeSeries(d.window.series)}}
	if !d.previous.start.IsZero() {
		windows = append(windows, map[string]any{"startedAt": d.previous.start, "series": makeSeries(d.previous.series)})
	}
	alerts := []dbAlert{}
	for key, st := range d.alerts {
		if !st.since.IsZero() {
			key.Space = d.resolveSpace(key.Space)
			alerts = append(alerts, dbAlert{key, st.since})
		}
	}
	active := make([]dbSample, 0, len(d.active))
	for _, sample := range d.active {
		sample.Running, sample.Ms, sample.Result = true, dbMillis(now.Sub(sample.At)), "running"
		sample.Space = d.resolveSpace(sample.Space)
		active = append(active, sample)
	}
	recent := make([]dbSample, 0, min(d.nextRecent, dbRecentCount))
	for i := d.nextRecent; i > d.nextRecent-min(d.nextRecent, dbRecentCount); i-- {
		sample := d.recent[(i-1)%dbRecentCount]
		sample.Space = d.resolveSpace(sample.Space)
		recent = append(recent, sample)
	}
	return map[string]any{
		"series": makeSeries(d.series), "windows": windows, "windowMs": dbWindow.Milliseconds(),
		"alerts": alerts, "active": active, "recent": recent,
		"droppedSeries": d.droppedSeries, "droppedActive": d.droppedActive,
		"slowAfterMs": dbSlowAfter.Milliseconds(), "waitAlertAfterMs": dbWaitAlertAfter.Milliseconds(),
		"stallAfterMs": dbStallAfter.Milliseconds(), "alertCount": dbAlertCount, "alertWindowMs": dbAlertWindow.Milliseconds(),
	}
}

func (s *Store) acquire(ctx context.Context, t *dbTrace) (*sql.Conn, dbSpan, error) {
	wait := t.start("acquire")
	conn, err := s.db.Conn(ctx)
	acquiredAt := time.Now()
	// The wait and hold use the same ID and meet at the checkout boundary.
	var hold dbSpan
	if err == nil {
		hold = t.startAt("hold", acquiredAt)
	}
	wait.resultAt(dbResult(err), acquiredAt)
	return conn, hold, err
}
