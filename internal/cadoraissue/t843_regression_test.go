package cadoraissue

import (
	"context"
	"database/sql"
	"path/filepath"
	"testing"

	"cadora/internal/store"
)

func TestNoAuthSendsNothing(t *testing.T) {
	path := filepath.Join(t.TempDir(), "control.db")
	s := t806StoreAt(t, path)
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// Model a database from before startup cleanup.
	if _, err := db.Exec("INSERT INTO config(key,value) VALUES(?,?)", "cadora_issues", `{"token":"legacy-pat","updated":1}`); err != nil {
		t.Fatal(err)
	}
	_, sent, _, err := s.BeginCadoraIssue("p", store.CadoraIssueInput{Kind: "bug", Area: "界面", Title: "已提交的另一条", Body: "x", Fields: "{}", Repo: TargetRepo, Reviewed: true})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.FinishCadoraIssue("p", sent.ID, 1, "u", "open"); err != nil {
		t.Fatal(err)
	}
	g := t839Server(t)
	svc := &Service{Store: s, BaseURL: g.URL, Review: t837Pass}
	got, err := svc.Submit(context.Background(), "p", Input{Report: t806Report()})
	if err != nil || got.Result != "manual" || got.Issue.ErrorCode != "NOT_CONFIGURED" {
		t.Fatalf("%+v %v", got, err)
	}
	if got, err = svc.Retry(context.Background(), "p", got.Issue.ID); err != nil || got.Result != "manual" {
		t.Fatalf("%+v %v", got, err)
	}
	if _, err := svc.Sync(context.Background(), "p"); err != nil {
		t.Fatal(err)
	}
	if g.count("") != 0 {
		t.Fatalf("GitHub was called: %v", g.calls)
	}
}
