// Package store keeps the control plane's process state in one SQLite file (WAL mode).
package store

import (
	"context"
	"database/sql"
	"database/sql/driver"
	_ "embed"
	"errors"
	"fmt"
	"log"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"cadora/internal/model"
	_ "modernc.org/sqlite"
)

//go:embed schema.sql
var schemaV1 string

//go:embed schema_v2.sql
var schemaV2 string

//go:embed schema_v3.sql
var schemaV3 string

//go:embed schema_v4.sql
var schemaV4 string

//go:embed schema_v5.sql
var schemaV5 string

//go:embed schema_v6.sql
var schemaV6 string

//go:embed schema_v7.sql
var schemaV7 string

//go:embed schema_v8.sql
var schemaV8 string

//go:embed schema_v9.sql
var schemaV9 string

//go:embed schema_v10.sql
var schemaV10 string

//go:embed schema_v11.sql
var schemaV11 string

//go:embed schema_v12.sql
var schemaV12 string

//go:embed schema_v13.sql
var schemaV13 string

//go:embed schema_v14.sql
var schemaV14 string

//go:embed schema_v15.sql
var schemaV15 string

//go:embed schema_v16.sql
var schemaV16 string

//go:embed schema_v17.sql
var schemaV17 string

//go:embed schema_v18.sql
var schemaV18 string

//go:embed schema_v19.sql
var schemaV19 string

//go:embed schema_v20.sql
var schemaV20 string

//go:embed schema_v21.sql
var schemaV21 string

//go:embed schema_v22.sql
var schemaV22 string

//go:embed schema_v23.sql
var schemaV23 string

//go:embed schema_v24.sql
var schemaV24 string

//go:embed schema_v25.sql
var schemaV25 string

//go:embed schema_v26.sql
var schemaV26 string

//go:embed schema_v27.sql
var schemaV27 string

//go:embed schema_v28.sql
var schemaV28 string

//go:embed schema_v29.sql
var schemaV29 string

//go:embed schema_v30.sql
var schemaV30 string

//go:embed schema_v31.sql
var schemaV31 string

//go:embed schema_v32.sql
var schemaV32 string

//go:embed schema_v33.sql
var schemaV33 string

//go:embed schema_v34.sql
var schemaV34 string

//go:embed schema_v35.sql
var schemaV35 string

//go:embed schema_v36.sql
var schemaV36 string

//go:embed schema_v37.sql
var schemaV37 string

//go:embed schema_v38.sql
var schemaV38 string

//go:embed schema_v39.sql
var schemaV39 string

//go:embed schema_v40.sql
var schemaV40 string

//go:embed schema_v41.sql
var schemaV41 string

//go:embed schema_v42.sql
var schemaV42 string

//go:embed schema_v43.sql
var schemaV43 string

//go:embed schema_v44.sql
var schemaV44 string

//go:embed schema_v45.sql
var schemaV45 string

//go:embed schema_v46.sql
var schemaV46 string

//go:embed schema_v47.sql
var schemaV47 string

//go:embed schema_v48.sql
var schemaV48 string

//go:embed schema_v49.sql
var schemaV49 string

//go:embed schema_v50.sql
var schemaV50 string

//go:embed schema_v51.sql
var schemaV51 string

//go:embed schema_v52.sql
var schemaV52 string

//go:embed schema_v53.sql
var schemaV53 string

//go:embed schema_v54.sql
var schemaV54 string

//go:embed schema_v55.sql
var schemaV55 string

//go:embed schema_v56.sql
var schemaV56 string

//go:embed schema_v57.sql
var schemaV57 string

//go:embed schema_v58.sql
var schemaV58 string

//go:embed schema_v59.sql
var schemaV59 string

//go:embed schema_v60.sql
var schemaV60 string

//go:embed schema_v61.sql
var schemaV61 string

//go:embed schema_v62.sql
var schemaV62 string

//go:embed schema_v63.sql
var schemaV63 string

//go:embed schema_v64.sql
var schemaV64 string

//go:embed schema_v65.sql
var schemaV65 string

//go:embed schema_v66.sql
var schemaV66 string

//go:embed schema_v67.sql
var schemaV67 string

//go:embed schema_v68.sql
var schemaV68 string

//go:embed schema_v69.sql
var schemaV69 string

//go:embed schema_v70.sql
var schemaV70 string

//go:embed schema_v71.sql
var schemaV71 string

//go:embed schema_v72.sql
var schemaV72 string

//go:embed schema_v73.sql
var schemaV73 string

//go:embed schema_v74.sql
var schemaV74 string

//go:embed schema_v75.sql
var schemaV75 string

//go:embed schema_v76.sql
var schemaV76 string

//go:embed schema_v77.sql
var schemaV77 string

//go:embed schema_v78.sql
var schemaV78 string

//go:embed schema_v79.sql
var schemaV79 string

//go:embed schema_v80.sql
var schemaV80 string

//go:embed schema_v81.sql
var schemaV81 string

//go:embed schema_v82.sql
var schemaV82 string

//go:embed schema_v83.sql
var schemaV83 string

// migrations[i] moves the schema from version i to i+1.
var migrationMu sync.Mutex

var migrations = []string{schemaV1, schemaV2, schemaV3, schemaV4, schemaV5, schemaV6, schemaV7, schemaV8, schemaV9, schemaV10, schemaV11, schemaV12, schemaV13, schemaV14, schemaV15, schemaV16, schemaV17, schemaV18, schemaV19, schemaV20, schemaV21, schemaV22, schemaV23, schemaV24, schemaV25, schemaV26, schemaV27, schemaV28, schemaV29, schemaV30, schemaV31, schemaV32, schemaV33, schemaV34, schemaV35, schemaV36, schemaV37, schemaV38, schemaV39, schemaV40, schemaV41, schemaV42, schemaV43, schemaV44, schemaV45, schemaV46, schemaV47, schemaV48, schemaV49, schemaV50, schemaV51, schemaV52, schemaV53, schemaV54, schemaV55, schemaV56, schemaV57, schemaV58, schemaV59, schemaV60, schemaV61, schemaV62, schemaV63, schemaV64, schemaV65, schemaV66, schemaV67, schemaV68, schemaV69, schemaV70, schemaV71, schemaV72, schemaV73, schemaV74, schemaV75, schemaV76, schemaV77, schemaV78, schemaV79, schemaV80, schemaV81, schemaV82, schemaV83}

// SchemaVersion is the schema version this binary migrates databases to (the number of migrations).
func SchemaVersion() int { return len(migrations) }

// Store is the control plane's database. Writes are serialised; every successful write calls OnChange.
type Store struct {
	db           *sql.DB
	path         string // database file; "" for in-memory databases
	queueChanged chan struct{}
	mu           writeMutex
	dbTiming     *dbTiming
	gen          atomic.Uint64 // bumped after every committed write (see Generation)
	// nextHealth keeps each space's recent /space/v1/next outcomes (see RecordNext).
	nextHealth nextBook
	Now        func() time.Time
	// CheckTimeout is how long an access check may stay without an answer (see SetCheckTimeout); 0: the default.
	CheckTimeout time.Duration
	// OnChange is called after each committed write with the topics it touched (used for SSE).
	OnChange func(topics ...string)
	// DataDir holds run logs and artifacts next to the database ("" keeps them in a temp dir, for tests).
	DataDir string
	// ExplainFailure turns a verification failure report into one or two plain sentences (the model).
	// Optional; it never decides whether verification passed.
	ExplainFailure func(projectID, report string) string

	// next tracks how /space/v1/next answers (T-171): the dispatch watch reports a run of 5xx at once.
	next nextHealth
	// diag remembers how the clock tick and the dispatch endpoint fared, for PM's diagnosis (diagnose.go).
	diag diagState
	// skips remembers why nextRun passed queued runs over, for the unclaimed-run patrol (dispatch_skips.go).
	skips skipBook
	// cleanupPatrol remembers when each space last requested a cleanup plan.
	cleanupPatrol cleanupPatrolTimes
	// PMGatesPrototypes holds new prototypes for PM's review before the person sees them (prototype_gate.go).
	// The server turns it on when PM watches the projects; off, prototypes go straight to the person.
	PMGatesPrototypes bool
	// PMTriagesStops hands every stop of a task (a step that cannot be retried by itself, the same failure
	// twice, a tool the engine refused) to PM before the person is asked (triage.go, repeat_stop.go).
	// The server turns it on when PM watches the projects; off, the person gets the card at once.
	PMTriagesStops bool
}

// Error is a request-level failure with an HTTP-like status.
type Error struct {
	Status  int    `json:"-"`
	Code    string `json:"code"`
	Message string `json:"message"`
	// Stage names the step that failed, when the caller should know where (dispatch reads, T-674).
	Stage string `json:"stage,omitempty"`
	cause error
}

func (e *Error) Error() string { return e.Message }
func (e *Error) Unwrap() error { return e.cause }

func fail(status int, code, format string, args ...any) error {
	return &Error{Status: status, Code: code, Message: fmt.Sprintf(format, args...)}
}

// ErrNotFound reports a missing record.
func notFound(what, id string) error { return fail(404, "NOT_FOUND", "%s %s not found", what, id) }

// Open opens (and if needed creates and migrates) the database at path. Use ":memory:" for tests.
func Open(path string) (*Store, error) {
	db, err := openSQLiteDB(path)
	if err != nil {
		return nil, err
	}
	return initStore(db, path)
}

func openSQLiteDB(path string) (*sql.DB, error) {
	dsn := "file:" + path + "?_pragma=foreign_keys(1)&_pragma=busy_timeout(5000)"
	if path != ":memory:" {
		dsn += "&_pragma=journal_mode(WAL)&_pragma=synchronous(NORMAL)"
	}
	db, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, fmt.Errorf("database schema probe failed: cannot open database: %w", err)
	}
	db.SetMaxOpenConns(1)
	return db, nil
}

func initStore(db *sql.DB, path string) (*Store, error) {
	s := &Store{db: db, queueChanged: make(chan struct{}, 1), Now: time.Now, OnChange: func(...string) {}}
	if path != ":memory:" {
		s.path = path
	}
	s.diag.c.since = s.now()
	if err := s.migrate(); err != nil {
		db.Close()
		return nil, err
	}
	if err := s.adoptContainers(); err != nil {
		db.Close()
		return nil, err
	}
	if err := s.backfillSpaceAssignments(); err != nil {
		db.Close()
		return nil, err
	}
	s.dbTiming = newDBTiming()
	go s.dbTiming.monitoring()
	return s, nil
}

// backfillSpaceAssignments ensures any devSpaces/verifySpaces already saved in project settings
// are also present in space_assignments (for databases updated before SaveSettings synced them).
func (s *Store) backfillSpaceAssignments() error {
	rows, err := s.db.Query("SELECT id, settings FROM projects")
	if err != nil {
		return err
	}
	type row struct{ id, settings string }
	var projects []row
	for rows.Next() {
		var r row
		if err := rows.Scan(&r.id, &r.settings); err != nil {
			rows.Close()
			return err
		}
		projects = append(projects, r)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()
	for _, p := range projects {
		var st model.ProjectSettings
		decodeJSON(p.settings, &st)
		for _, spaceID := range uniqueSpaces(st.DevSpaces, st.VerifySpaces) {
			if _, err := s.db.Exec(
				`INSERT OR IGNORE INTO space_assignments(project_id,space_id) SELECT ?, id FROM spaces WHERE id=?`,
				p.id, spaceID,
			); err != nil {
				return err
			}
		}
	}
	return nil
}

func (s *Store) Close() error {
	if s.dbTiming != nil {
		s.dbTiming.stopOnce.Do(func() { close(s.dbTiming.stop) })
	}
	return s.db.Close()
}

func (s *Store) migrate() error {
	migrationMu.Lock()
	defer migrationMu.Unlock()
	var v int
	if err := s.db.QueryRow("PRAGMA user_version").Scan(&v); err != nil {
		return fmt.Errorf("database schema probe failed: cannot read user_version: %w", err)
	}
	if v < 0 {
		return fmt.Errorf("invalid database schema version %d", v)
	}
	if v > len(migrations) {
		return fmt.Errorf("database schema version %d is newer than this binary supports (%d); upgrade the binary", v, len(migrations))
	}
	// Detect drift before pending migrations can fail on a missing dependency.
	// Objects v43 restores are not drift yet.
	if v > 0 && v < len(migrations) {
		if err := checkSchema(s.db, v, func(k schemaKey) bool { return repairedByV43(v, k) }); err != nil {
			return err
		}
		if s.path != "" {
			if err := s.backupBeforeMigrate(v); err != nil {
				return err
			}
		}
	}
	for ; v < len(migrations); v++ {
		tx, err := s.db.Begin()
		if err != nil {
			return err
		}
		if v+1 == 43 { // Same transaction as the SQL and the version bump.
			if err := repairV36Leftovers(tx); err != nil {
				tx.Rollback()
				return fmt.Errorf("migrate schema to v43: %w", err)
			}
		}
		migration := migrations[v]
		// A replay from an older user_version can encounter already installed
		// v38/v39 objects. Skip only complete sets, never a partial install.
		if v+1 == 38 || v+1 == 39 {
			var installed bool
			probe := `SELECT count(*)=8 AND EXISTS(SELECT 1 FROM pragma_table_info('decisions') WHERE name='report_key')
				FROM sqlite_schema WHERE name IN ('active_pm_report','dependency_watch','dependency_project',
					'dependency_queue','dependency_run','dependency_task','dependency_bot_added','dependency_bot')`
			if v+1 == 39 {
				probe = `SELECT count(*)=3 FROM sqlite_schema WHERE name IN ('step_skips','step_skips_task','step_skips_run')`
			}
			if err := tx.QueryRow(probe).Scan(&installed); err != nil {
				tx.Rollback()
				return err
			}
			if installed {
				migration = ""
			}
		}
		if v+1 == 40 {
			// SQLite has no ADD COLUMN IF NOT EXISTS; skip v40 when tasks.engine_mode is already there.
			var exists bool
			if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM pragma_table_info('tasks') WHERE name = 'engine_mode')`).Scan(&exists); err != nil {
				tx.Rollback()
				return err
			}
			if exists {
				migration = ""
			}
		}
		if table, column, ok := soleAddColumn(migration); ok {
			// Same for later single-column migrations, found by content so the number can move at merge time.
			var exists bool
			if err := tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM pragma_table_info(?) WHERE name = ?)`, table, column).Scan(&exists); err != nil {
				tx.Rollback()
				return err
			}
			if exists {
				migration = ""
			}
		}
		if migration == schemaV54 {
			if err := backfillPlatforms(tx); err != nil {
				tx.Rollback()
				return fmt.Errorf("backfill task platforms: %w", err)
			}
		}
		if migration == schemaV50 || migration == schemaV62 || migration == schemaV63 || migration == schemaV75 || migration == schemaV76 || migration == schemaV78 { // matched by content: its number is taken at merge time
			if migration, err = withoutExistingColumns(tx, migration); err != nil {
				tx.Rollback()
				return err
			}
		}
		if _, err := tx.Exec(migration); err != nil {
			tx.Rollback()
			return fmt.Errorf("migrate schema to v%d: %w", v+1, err)
		}
		if migration == schemaV72 {
			if err := backfillPlanDM(tx); err != nil {
				tx.Rollback()
				return fmt.Errorf("backfill plan replies: %w", err)
			}
		}
		if v+1 == 39 {
			if err := upgradeSkipCards(tx); err != nil {
				tx.Rollback()
				return err
			}
		}
		if v+1 == 36 {
			if err := reorderProjects(tx); err != nil {
				tx.Rollback()
				return err
			}
		}
		if _, err := tx.Exec(fmt.Sprintf("PRAGMA user_version = %d", v+1)); err != nil {
			tx.Rollback()
			return err
		}
		if err := tx.Commit(); err != nil {
			return err
		}
	}
	return checkSchema(s.db, v, nil)
}

// withoutExistingColumns drops each "ALTER TABLE t ADD COLUMN c ..." statement whose column t already has
// (SQLite has no ADD COLUMN IF NOT EXISTS), keeping the rest of the migration as it is.
func withoutExistingColumns(tx *sql.Tx, migration string) (string, error) {
	var code []string // comment lines dropped first: a comment may hold a semicolon
	for _, line := range strings.Split(migration, "\n") {
		if !strings.HasPrefix(strings.TrimSpace(line), "--") {
			code = append(code, line)
		}
	}
	var keep []string
	for _, stmt := range strings.SplitAfter(strings.Join(code, "\n"), ";") {
		f := strings.Fields(stmt)
		if len(f) >= 6 && strings.EqualFold(f[0], "ALTER") && strings.EqualFold(f[3], "ADD") && strings.EqualFold(f[4], "COLUMN") {
			var exists bool
			if err := tx.QueryRow("SELECT EXISTS(SELECT 1 FROM pragma_table_info(?) WHERE name=?)", f[2], f[5]).Scan(&exists); err != nil {
				return "", err
			}
			if exists {
				continue
			}
		}
		keep = append(keep, stmt)
	}
	return strings.Join(keep, ""), nil
}

var addColumnOnly = regexp.MustCompile(`(?is)^\s*ALTER\s+TABLE\s+(\w+)\s+ADD\s+COLUMN\s+(\w+)\b[^;]*;\s*$`)

// soleAddColumn reports the table and column of a migration that only adds one column (comments aside).
func soleAddColumn(migration string) (table, column string, ok bool) {
	var body []string
	for _, line := range strings.Split(migration, "\n") {
		if t := strings.TrimSpace(line); t != "" && !strings.HasPrefix(t, "--") {
			body = append(body, line)
		}
	}
	m := addColumnOnly.FindStringSubmatch(strings.Join(body, "\n"))
	if m == nil {
		return "", "", false
	}
	return m[1], m[2], true
}

func (s *Store) now() int64 { return s.Now().UnixMilli() }

// beijing is the zone every time people read in Cadora is shown in (T-337): reset and retry times are
// written in 北京时间, never in the server's own zone (often UTC).
var beijing = time.FixedZone("CST", 8*60*60)

// atBeijing formats a moment for display in Beijing time, without a zone suffix.
func atBeijing(ms int64, layout string) string {
	return time.UnixMilli(ms).In(beijing).Format(layout)
}

// write runs fn in a transaction and announces the topics it touched once the transaction commits.
func (s *Store) write(topics []string, fn func(tx *sql.Tx) error) error {
	// Use the Store method as the label for writes outside the scheduler.
	name := "store.write"
	pc, _, _, _ := runtime.Caller(1)
	if caller := runtime.FuncForPC(pc); caller != nil {
		name = strings.TrimPrefix(caller.Name(), "cadora/internal/store.(*Store).")
	}
	return s.writeNamed(name, topics, fn)
}

func (s *Store) writeNamed(name string, topics []string, fn func(*sql.Tx) error) error {
	trace := s.dbTrace(name, "", "")
	return s.writeDB(context.Background(), &trace, topics, func(tx *sql.Tx, _ *dbTrace) error {
		return fn(tx)
	})
}

func (s *Store) writeDB(ctx context.Context, trace *dbTrace, topics []string, fn func(*sql.Tx, *dbTrace) error) (err error) {
	wait := trace.start("store_mu")
	err = s.mu.lock(ctx)
	wait.end(err)
	if err != nil {
		return err
	}
	defer s.mu.unlock()
	conn, hold, err := s.acquire(ctx, trace)
	if err != nil {
		return err
	}
	release := func() {
		if conn != nil {
			conn.Close()
			conn = nil
			if err == nil && trace.holdResult != "" {
				hold.result(trace.holdResult)
			} else {
				hold.end(err)
			}
		}
	}
	defer release()

	begin := trace.start("begin")
	// Once a write starts it stays atomic, even if the client disconnects.
	// The request context bounds checkout, and we check it before starting.
	err = ctx.Err()
	if err != nil {
		begin.end(err)
		return err
	}
	tx, err := conn.BeginTx(context.Background(), nil)
	begin.end(err)
	if err != nil {
		return err
	}
	defer tx.Rollback()
	work := trace.start("transaction")
	if trace.target.Operation == "/next" {
		err = fn(tx, trace)
	} else {
		execution := trace.start("execute")
		err = fn(tx, trace)
		execution.end(err)
	}
	if err == nil && (contains(topics, TopicTasks) || contains(topics, TopicBots)) {
		deps := trace.start("dependency_updates")
		var posted bool
		posted, err = checkDependencyChanges(tx, s.now())
		deps.end(err)
		if posted && !contains(topics, TopicMessages) {
			topics = append(topics, TopicMessages)
		}
	}
	work.end(err)
	if err != nil {
		return err
	}
	commit := trace.start("commit")
	err = tx.Commit()
	commit.end(err)
	if err != nil {
		// SQLite can leave the transaction open after a failed COMMIT. database/sql
		// has already finished the Tx, so clean up on the still-checked-out Conn.
		rollback := trace.start("rollback")
		_, rollbackErr := conn.ExecContext(context.Background(), "ROLLBACK")
		if rollbackErr != nil && !strings.Contains(rollbackErr.Error(), "no transaction is active") {
			conn.Raw(func(any) error { return driver.ErrBadConn })
			err = errors.Join(err, rollbackErr)
		}
		rollback.end(rollbackErr)
		return err
	}
	release()
	s.gen.Add(1)
	s.OnChange(topics...)
	return nil
}

// Generation changes after every committed write. Read caches keep an answer only while it is unchanged,
// so a cached read is never older than the last write.
func (s *Store) Generation() uint64 { return s.gen.Load() }

// DBStats reports the connection pool: the database has one connection, so WaitCount and WaitDuration
// are cumulative across all operations using the pool.
func (s *Store) DBStats() sql.DBStats { return s.db.Stats() }

// backupBeforeMigrate copies the database next to itself and checks the copy
// before any migration touches it. Without a verified copy the upgrade stops.
func (s *Store) backupBeforeMigrate(version int) error {
	path := fmt.Sprintf("%s.v%d-%s.bak", s.path, version, time.Now().Format("20060102-150405"))
	if err := s.Backup(path); err != nil {
		return fmt.Errorf("backup before migrating from v%d to %s failed, database left unchanged: %w", version, path, err)
	}
	if err := verifyBackup(path, version); err != nil {
		return fmt.Errorf("backup %s before migrating from v%d failed verification, database left unchanged: %w", path, version, err)
	}
	log.Printf("database backed up to %s before migrating from v%d to v%d", path, version, len(migrations))
	return nil
}

func verifyBackup(path string, version int) error {
	db, err := sql.Open("sqlite", "file:"+path+"?mode=ro")
	if err != nil {
		return err
	}
	defer db.Close()
	var result string
	if err := db.QueryRow("PRAGMA integrity_check").Scan(&result); err != nil {
		return err
	}
	if result != "ok" {
		return fmt.Errorf("integrity_check: %s", result)
	}
	var v int
	if err := db.QueryRow("PRAGMA user_version").Scan(&v); err != nil {
		return err
	}
	if v != version {
		return fmt.Errorf("copy is at v%d, want v%d", v, version)
	}
	return nil
}

// Backup writes a consistent copy of the database to path while the server runs.
func (s *Store) Backup(path string) error {
	_, err := s.db.Exec("VACUUM INTO ?", path)
	return err
}

func nextID(tx *sql.Tx, counter, prefix string) (string, error) {
	var v int64
	err := tx.QueryRow("SELECT value FROM counters WHERE name=?", counter).Scan(&v)
	if errors.Is(err, sql.ErrNoRows) {
		v = 0
	} else if err != nil {
		return "", err
	}
	v++
	if _, err := tx.Exec("INSERT INTO counters(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value", counter, v); err != nil {
		return "", err
	}
	return fmt.Sprintf("%s%d", prefix, v), nil
}

// Fail is an API error with an HTTP status (for handlers outside the store).
func Fail(status int, code, format string, args ...any) error {
	return fail(status, code, format, args...)
}
