package store

import (
	"context"
	"database/sql"
	"errors"
	"path/filepath"
	"slices"
	"sync"
	"testing"
	"time"
)

func TestDBTimingPairsHolderAndWaiters(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	held, release := make(chan struct{}), make(chan struct{})
	holder := make(chan error, 1)
	go func() {
		holder <- s.writeNamed("pm_patrol", nil, func(*sql.Tx) error {
			close(held)
			<-release
			return nil
		})
	}()
	releaseHolder := sync.OnceFunc(func() {
		close(release)
		if err := <-holder; err != nil {
			t.Error(err)
		}
	})
	defer releaseHolder()
	<-held

	poolWaiter, mutexWaiter := make(chan error, 1), make(chan error, 1)
	go func() { poolWaiter <- s.ReadDB(ctx, "task_detail", "T-1").scan("SELECT 1", nil, new(int)) }()
	go func() {
		_, err := s.NextRunContext(ctx, "space-one")
		mutexWaiter <- err
	}()
	waitFor := time.Now().Add(time.Second)
	for {
		active := s.DBTiming().(map[string]any)["active"].([]dbSample)
		found := func(op, stage string) bool {
			return slices.ContainsFunc(active, func(sample dbSample) bool {
				return sample.Operation == op && sample.Stage == stage && sample.Running
			})
		}
		if found("pm_patrol", "hold") && found("task_detail", "acquire") && found("/next", "store_mu") {
			t.Logf("simultaneous database samples: %v", active)
			break
		}
		if time.Now().After(waitFor) {
			t.Fatalf("missing connection or mutex timing: %v", active)
		}
		time.Sleep(time.Millisecond)
	}

	// The independent monitor emits a sample and alert while every DB operation is still blocked.
	poolAlert := func() bool {
		alerts := s.DBTiming().(map[string]any)["alerts"].([]dbAlert)
		return slices.ContainsFunc(alerts, func(a dbAlert) bool {
			return a.Operation == "task_detail" && a.Stage == "acquire" && a.Result == "pool_wait"
		})
	}
	waitFor = time.Now().Add(dbStallAfter + 2*time.Second)
	for !poolAlert() {
		if time.Now().After(waitFor) {
			t.Fatal("missing pool alert while the holder is still running")
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	for _, waiter := range []chan error{poolWaiter, mutexWaiter} {
		select {
		case err := <-waiter:
			if !errors.Is(err, context.Canceled) {
				t.Fatalf("wait ended with %v", err)
			}
		case <-time.After(time.Second):
			t.Fatal("canceled caller still waiting on database")
		}
	}
	releaseHolder()
	for range dbAlertCount {
		if err := s.ReadDB(context.Background(), "task_detail", "T-1").scan("SELECT 1", nil, new(int)); err != nil {
			t.Fatal(err)
		}
	}
	if poolAlert() {
		t.Fatal("pool wait alert did not clear after healthy acquisitions")
	}
	series := s.DBTiming().(map[string]any)["series"].([]dbSeries)
	for _, key := range []dbSeriesKey{
		{"task_detail", "", "acquire", "client_canceled"},
		{"/next", "space-one", "store_mu", "client_canceled"},
	} {
		if !slices.ContainsFunc(series, func(st dbSeries) bool { return st.dbSeriesKey == key && st.Count == 1 }) {
			t.Errorf("missing cancellation at %+v", key)
		}
	}
}

func TestDBTimingSQLiteBusyAndRecovery(t *testing.T) {
	path := filepath.Join(t.TempDir(), "control.db")
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.db.Exec("PRAGMA busy_timeout=0"); err != nil {
		t.Fatal(err)
	}
	invite, err := s.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	id, _, err := s.JoinSpace(invite, "space", 1, nil, Detected{})
	if err != nil {
		t.Fatal(err)
	}

	external, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer external.Close()
	conn, err := external.Conn(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err = conn.ExecContext(context.Background(), "BEGIN IMMEDIATE"); err != nil {
		t.Fatal(err)
	}
	for range dbAlertCount {
		if spec, err := s.NextRun(id); spec != nil || dbResult(err) != "sqlite_busy" {
			t.Fatalf("blocked attempt returned spec=%v, error=%v", spec, err)
		}
	}
	alerts := s.DBTiming().(map[string]any)["alerts"].([]dbAlert)
	if len(alerts) != 1 || alerts[0].dbSeriesKey != (dbSeriesKey{"/next", id, "heartbeat_write", "sqlite_busy"}) {
		t.Fatalf("wrong SQLite contention alert: %v", alerts)
	}

	if _, err = conn.ExecContext(context.Background(), "ROLLBACK"); err != nil {
		t.Fatal(err)
	}
	for range dbAlertCount {
		if spec, err := s.NextRun(id); spec != nil || err != nil {
			t.Fatalf("recovered attempt returned spec=%v, error=%v", spec, err)
		}
	}
	timing := s.DBTiming().(map[string]any)
	if alerts := timing["alerts"].([]dbAlert); len(alerts) != 0 {
		t.Fatalf("stale contention alert: %v", alerts)
	}
	stats := timing["series"].([]dbSeries)
	for _, key := range []dbSeriesKey{
		{"/next", id, "heartbeat_write", "sqlite_busy"},
		{"/next", id, "eligibility", "ok"},
		{"/next", id, "hold", "empty"},
		{"/next", id, "commit", "ok"},
	} {
		if !slices.ContainsFunc(stats, func(st dbSeries) bool { return st.dbSeriesKey == key && st.Count == dbAlertCount }) {
			t.Errorf("missing statistics for %+v", key)
		}
	}
}

func TestDBTimingDistinguishesMissingPlanCapability(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/demo.git", "dev"); err != nil {
		t.Fatal(err)
	}
	invite, err := s.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	id, _, err := s.JoinSpace(invite, "space", 1, nil, Detected{OS: "linux", Engines: []string{"claude"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.AssignSpace("demo", id); err != nil {
		t.Fatal(err)
	}
	if _, err := s.AddBot("demo", "plan", "方案", "claude"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreatePlanTask("demo", NewPlan{Title: "计划", Brief: "测试", Reason: "测试", By: "pm"}); err != nil {
		t.Fatal(err)
	}
	if spec, err := s.NextRun(id); spec != nil || err != nil {
		t.Fatalf("unsupported space returned spec=%v, error=%v", spec, err)
	}
	stats := s.DBTiming().(map[string]any)["series"].([]dbSeries)
	if !slices.ContainsFunc(stats, func(st dbSeries) bool {
		return st.dbSeriesKey == (dbSeriesKey{"/next", id, "hold", "plan_unsupported"}) && st.Count == 1
	}) {
		t.Fatalf("missing plan capability result for %s", id)
	}
}

func TestDBTimingDistinguishesSQLiteLocked(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	conn, err := s.db.Conn(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	if _, err = conn.ExecContext(context.Background(), "CREATE TABLE test_lock (id); INSERT INTO test_lock VALUES (1),(2)"); err != nil {
		t.Fatal(err)
	}
	rows, err := conn.QueryContext(context.Background(), "SELECT id FROM test_lock")
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	if !rows.Next() {
		t.Fatalf("missing row: %v", rows.Err())
	}
	_, err = conn.ExecContext(context.Background(), "DROP TABLE test_lock")
	if dbResult(err) != "sqlite_locked" {
		t.Fatalf("SQLite table lock classified as %s: %v", dbResult(err), err)
	}
}

func TestDBTimingFailedCommitReleasesTransaction(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.db.Exec(`
		CREATE TABLE test_parent (id PRIMARY KEY);
		CREATE TABLE test_child (id REFERENCES test_parent(id) DEFERRABLE INITIALLY DEFERRED)
	`); err != nil {
		t.Fatal(err)
	}
	if err := s.writeNamed("test_write", nil, func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO test_child VALUES (1)")
		return err
	}); err == nil {
		t.Fatal("invalid deferred foreign key committed")
	}
	if err := s.writeNamed("test_write", nil, func(tx *sql.Tx) error {
		var count int
		if err := tx.QueryRow("SELECT count(*) FROM test_child").Scan(&count); err != nil {
			return err
		}
		if count != 0 {
			t.Fatalf("failed transaction left %d rows", count)
		}
		return nil
	}); err != nil {
		t.Fatalf("connection could not be reused after failed commit: %v", err)
	}
	stats := s.DBTiming().(map[string]any)["series"].([]dbSeries)
	if !slices.ContainsFunc(stats, func(st dbSeries) bool {
		return st.dbSeriesKey == (dbSeriesKey{"test_write", "", "commit", "error"}) && st.Count == 1
	}) {
		t.Fatal("missing commit failure timing")
	}
}
