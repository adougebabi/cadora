package store

import (
	"database/sql"
	"path/filepath"
	"testing"

	"cadora/internal/engine"
)

func TestUsageMigrationFromV22(t *testing.T) {
	path := filepath.Join(t.TempDir(), "v22.db")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	for i, q := range migrations[:22] {
		if _, err := db.Exec(q); err != nil {
			t.Fatalf("schema v%d: %v", i+1, err)
		}
	}
	if _, err := db.Exec(`PRAGMA user_version=22;
 INSERT INTO usage_ledger(project_id,kind,tokens_in,tokens_out,day,at) VALUES('demo','pm',51,12,'2026-12-01',123)`); err != nil {
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	s, err := Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	var u engine.TokenUsage
	if err := s.db.QueryRow("SELECT tokens_in,tokens_out,tokens_cached,tokens_cache_write FROM usage_ledger WHERE project_id='demo' AND at=123").Scan(&u.InputTokens, &u.OutputTokens, &u.CachedTokens, &u.CacheWriteTokens); err != nil {
		t.Fatal(err)
	}
	if u != (engine.TokenUsage{InputTokens: 51, OutputTokens: 12}) {
		t.Fatalf("old usage = %+v", u)
	}
}

func TestFinishRunRecordsCachedTokens(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.CreateProject("demo", "Demo", "file:///none.git", "main"); err != nil {
		t.Fatal(err)
	}
	code, err := s.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	id, _, err := s.JoinSpace(code, "test", 1, nil, Detected{OS: "linux", Engines: []string{"claude", "script"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.AssignSpace("demo", id); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateTask("demo", NewTask{Title: "test", Bot: "demo-dev-1"}); err != nil {
		t.Fatal(err)
	}
	run, err := s.NextRun(id)
	if err != nil || run == nil {
		t.Fatalf("NextRun = %v, %v", run, err)
	}
	want := engine.TokenUsage{InputTokens: 100, OutputTokens: 7, CachedTokens: 60, CacheWriteTokens: 25}
	if err := s.FinishRun(id, run.RunID, RunResult{Outcome: "succeeded", Commits: 1, TokenUsage: want}); err != nil {
		t.Fatal(err)
	}
	var got engine.TokenUsage
	if err := s.db.QueryRow("SELECT tokens_in,tokens_out,tokens_cached,tokens_cache_write FROM usage_ledger WHERE run_id=?", run.RunID).Scan(&got.InputTokens, &got.OutputTokens, &got.CachedTokens, &got.CacheWriteTokens); err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("usage = %+v, want %+v", got, want)
	}
}
