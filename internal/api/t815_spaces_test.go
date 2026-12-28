package api_test

import (
	"database/sql"
	"path/filepath"
	"testing"

	"cadora/internal/store"
)

func TestSpacesProjectSharesHTTP(t *testing.T) {
	path := filepath.Join(t.TempDir(), "shares.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	store.PasswordRounds = 1000
	if err := s.SetPassword("me", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	c := loggedInQueueClient(t, s)
	for _, id := range []string{"demo", "other"} {
		if _, err := s.CreateProject(id, id, "file:///tmp/none.git", "main"); err != nil {
			t.Fatal(err)
		}
	}
	join := func(name string, slots int) string {
		t.Helper()
		invite, err := s.CreateInvite()
		if err != nil {
			t.Fatal(err)
		}
		sp, _, err := s.JoinSpace(invite, name, slots, nil, store.Detected{CPUs: 4, Engines: []string{"claude", "script"}})
		if err != nil {
			t.Fatal(err)
		}
		if err := s.AssignSpace("demo", sp); err != nil {
			t.Fatal(err)
		}
		return sp
	}
	a, secondSpace := join("a", 2), join("b", 3)
	if err := s.AssignSpace("other", a); err != nil {
		t.Fatal(err)
	}
	bot, err := s.AddBoundBot("demo", "dev", "second", secondSpace, "script")
	if err != nil {
		t.Fatal(err)
	}
	create := func(project, bot, title string) string {
		t.Helper()
		task, err := s.CreateTask(project, store.NewTask{Title: title, Bot: bot})
		if err != nil {
			t.Fatal(err)
		}
		return task.ID
	}
	create("demo", "demo-dev-1", "queued on a")
	create("demo", bot.ID, "queued on b")
	other := create("other", "other-dev-1", "queued by other")
	override, err := s.CreateSlotOverride("other", "me", 1)
	if err != nil {
		t.Fatal(err)
	}

	read := func(path string) []any {
		t.Helper()
		code, _, list := c.do("GET", path, "")
		if code != 200 || len(list) != 2 {
			t.Fatalf("GET %s: %d %v", path, code, list)
		}
		return list
	}
	list := read("/api/v1/spaces")
	for _, pid := range []string{"demo", "other"} {
		code, plan, _ := c.do("GET", "/api/v1/projects/"+pid+"/slot-shares", "")
		if code != 200 {
			t.Fatalf("slot-shares for %s: %d %v", pid, code, plan)
		}
		expected := map[string]map[string]any{}
		for _, row := range plan["spaces"].([]any) {
			sp := row.(map[string]any)
			expected[sp["spaceId"].(string)] = sp
		}
		for _, row := range list {
			sp := row.(map[string]any)
			want := expected[sp["id"].(string)]
			var share map[string]any
			shares, _ := sp["projectShares"].([]any)
			for _, entry := range shares {
				if p := entry.(map[string]any); p["projectId"] == pid {
					share = p
				}
			}
			if (share == nil) != (want == nil) {
				t.Fatalf("project %s on space %s: got %v, expected %v", pid, sp["id"], share, want)
			}
			if want == nil {
				continue
			}
			if share["queued"] != 1.0 || (pid == "other" && share["priorityUntil"] != float64(override.Until)) {
				t.Fatalf("unexpected queue or priority: %v", share)
			}
			for _, key := range []string{"running", "share", "available", "others"} {
				if share[key] != want[key] {
					t.Fatalf("project %s on space %s: %s got %v, expected %v", pid, sp["id"], key, share[key], want[key])
				}
			}
			botLimits := map[string]any{}
			for _, row := range want["bots"].([]any) {
				b := row.(map[string]any)
				botLimits[b["botId"].(string)] = b["target"]
			}
			for _, entry := range sp["bots"].([]any) {
				b := entry.(map[string]any)
				if b["projectId"] != pid {
					continue
				}
				wantLimit, developer := botLimits[b["id"].(string)]
				if !developer {
					wantLimit = want["available"]
				}
				if b["slotLimit"] != wantLimit || b["id"] == bot.ID && sp["id"] != secondSpace {
					t.Fatalf("bot %v: expected limit %v", b, wantLimit)
				}
				delete(botLimits, b["id"].(string))
			}
			if len(botLimits) != 0 {
				t.Fatalf("missing developers on %s: %v", sp["id"], botLimits)
			}
		}
	}

	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	// A future retry is excluded from dispatch demand. The invalid numeric value
	// makes the secondary queue read fail for just the other project.
	if _, err := db.Exec(`UPDATE runs SET result='{"retryAt":"unreadable"}' WHERE task_id=?`, other); err != nil {
		t.Fatal(err)
	}
	for _, row := range read("/api/v1/spaces") {
		sp := row.(map[string]any)
		shares, _ := sp["projectShares"].([]any)
		if len(shares) != 1 || shares[0].(map[string]any)["projectId"] != "demo" {
			t.Fatalf("space %s should omit the unreadable project: %v", sp["id"], shares)
		}
	}
	for _, row := range read("/api/v1/spaces?project=demo") {
		if shares, _ := row.(map[string]any)["projectShares"].([]any); len(shares) != 1 || shares[0].(map[string]any)["projectId"] != "demo" {
			t.Fatalf("project spaces returned unexpected shares: %v", shares)
		}
	}
}
