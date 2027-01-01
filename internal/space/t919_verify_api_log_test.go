package space

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"cadora/internal/model"
)

// TestT919HelperServer acts as a lightweight API process for TestT919APILogPersistenceAndRepeatedReports.
func TestT919HelperServer(t *testing.T) {
	if os.Getenv("CADORA_T919_HELPER") != "1" {
		return
	}
	port := os.Getenv("PORT_API")
	if port == "" {
		t.Fatal("PORT_API not set")
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte("ok"))
	})
	mux.HandleFunc("/report", func(w http.ResponseWriter, r *http.Request) {
		spaceID := r.URL.Query().Get("space")
		log.Printf("space %s reported invalid capabilities: malformed revision; treating it as outdated", spaceID)
		w.WriteHeader(http.StatusOK)
	})
	log.Printf("helper api listening on 127.0.0.1:%s", port)
	if err := http.ListenAndServe("127.0.0.1:"+port, mux); err != nil {
		t.Fatal(err)
	}
}

// cadora: T-919 C1
// cadora: T-919 C2
func TestT919APILogPersistenceAndRepeatedReports(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	temp := t.TempDir()
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	// Verification runs these tests with its own CADORA_API_LOG exported; that log is not this run's.
	outerLog := filepath.Join(temp, "outer-api.log")
	const outerRecord = "space space-outer reported invalid capabilities: outer run"
	if err := os.WriteFile(outerLog, []byte(outerRecord+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("CADORA_API_LOG", outerLog)

	logPath := filepath.Join(temp, "cadora-api-{{port:api}}.log")
	rep := newReporter(nil, "T-919", nil)
	start := "CADORA_T919_HELPER=1 " + strconv.Quote(exe) + " -test.run=^TestT919HelperServer$"
	recipe, err := parseRecipe([]byte(fmt.Sprintf("services:\n  - name: api\n    start: %q\n    log: %q\n    health: /healthz\n    timeout: 15\n", start, logPath)))
	if err != nil {
		t.Fatal(err)
	}

	reportInvalidCapabilities := func(port int, spaceID string) {
		t.Helper()
		res, err := http.Get(fmt.Sprintf("http://127.0.0.1:%d/report?space=%s", port, spaceID))
		if err != nil {
			t.Fatal(err)
		}
		res.Body.Close()
		if res.StatusCode != http.StatusOK {
			t.Fatalf("report returned %d", res.StatusCode)
		}
	}

	// Run 1: start API, record one invalid capability report, then stop.
	e1, failed := startEnv(ctx, temp, recipe, rep)
	if failed != nil {
		t.Fatalf("start API service (run 1): %+v", failed)
	}
	port := e1.ports["api"]
	expandedLog := e1.logs["api"]
	reportInvalidCapabilities(port, "space-run1")
	want1 := "space space-run1 reported invalid capabilities:"
	e1.stop()

	rawBeforeRestart, err := os.ReadFile(expandedLog)
	if err != nil {
		t.Fatalf("read log before restart: %v", err)
	}
	if !strings.Contains(string(rawBeforeRestart), want1) {
		t.Fatalf("expected run 1 record %q in %s before restart", want1, expandedLog)
	}

	// Run 2: restart API on the same port and log path; verify C1 (old record kept) and C2.
	e2 := &verifyEnv{
		work:  temp,
		port:  port,
		ports: map[string]int{"api": port},
		names: []string{"api"},
		logs:  map[string]string{"api": expandedLog},
	}
	if failed := e2.startService(ctx, recipe.Services[0], rep); failed != nil {
		t.Fatalf("restart API service (run 2): %+v", failed)
	}
	defer e2.stop()

	// C1: previous run's log record must still be in the log file after restart.
	rawAfterRestart, err := os.ReadFile(expandedLog)
	if err != nil {
		t.Fatalf("read log after restart: %v", err)
	}
	if !strings.Contains(string(rawAfterRestart), want1) {
		t.Fatalf("C1 failed: log record %q before restart was lost/overwritten after restart", want1)
	}

	// C2 (no new logs yet): leftover records from run 1 must not be excerpted as run 2 records.
	noNewLog := e2.checkOnce(ctx, model.Check{ID: "no-new-log", Run: "exit 1"}, rep)
	if noNewLog.Status != "fail" {
		t.Fatalf("expected fail status, got %q", noNewLog.Status)
	}
	if strings.Contains(noNewLog.Summary, "API 服务进程日志关键行：") || strings.Contains(noNewLog.Summary, want1) || strings.Contains(noNewLog.Output, want1) {
		t.Fatalf("C2 failed: leftover record from previous run was excerpted when current run produced no logs: summary=%q output=%q", noNewLog.Summary, noNewLog.Output)
	}

	// C2 (repeated capability error in current run): all occurrences (>40) must appear in excerpt.
	const repeatCount = 45
	for range repeatCount {
		reportInvalidCapabilities(port, "space-run2")
	}
	want2 := "space space-run2 reported invalid capabilities:"
	// The service's output reaches the file through a pipe, so wait for the last record before checking.
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		raw, err := os.ReadFile(expandedLog)
		if err == nil && strings.Count(string(raw), want2) == repeatCount {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("log never received all %d records: err=%v log=%q", repeatCount, err, raw)
		}
	}
	repeated := e2.checkOnce(ctx, model.Check{ID: "repeated-cap", Run: "exit 1"}, rep)
	if repeated.Status != "fail" {
		t.Fatalf("expected fail status, got %q", repeated.Status)
	}
	if gotCount := strings.Count(repeated.Summary, want2); gotCount != repeatCount {
		t.Fatalf("C2 failed: expected %d occurrences of %q in Summary, got %d; summary=%q", repeatCount, want2, gotCount, repeated.Summary)
	}
	if gotCount := strings.Count(repeated.Output, want2); gotCount != repeatCount {
		t.Fatalf("C2 failed: expected %d occurrences of %q in Output, got %d; output=%q", repeatCount, want2, gotCount, repeated.Output)
	}
	for _, stale := range []string{want1, outerRecord} {
		if strings.Contains(repeated.Summary, stale) || strings.Contains(repeated.Output, stale) {
			t.Fatalf("C2 failed: record %q from another run leaked into run2 excerpt: %q", stale, repeated.Summary)
		}
	}

	// C2 (unreadable/missing log): verification continues without empty/broken excerpt.
	e2.stop()
	if err := os.Remove(expandedLog); err != nil {
		t.Fatalf("remove log to simulate unreadable log: %v", err)
	}
	missingLog := e2.checkOnce(ctx, model.Check{ID: "missing-log", Run: "exit 1"}, rep)
	if missingLog.Status != "fail" {
		t.Fatalf("expected fail status with missing log, got %q", missingLog.Status)
	}
	if strings.Contains(missingLog.Summary, "API 服务进程日志关键行：") || strings.Contains(missingLog.Output, "API 服务进程日志关键行：") {
		t.Fatalf("C2 failed: missing log produced empty/broken excerpt heading: summary=%q output=%q", missingLog.Summary, missingLog.Output)
	}
}
