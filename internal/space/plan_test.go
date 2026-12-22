package space_test

import (
	"context"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/engine"
	"cadora/internal/events"
	"cadora/internal/space"
	"cadora/internal/store"
)

// A plan run on a space: the plan bot writes plan.json read-only, the plan comes back for approval, and the
// repository is left alone.
func TestPlanRunEndToEnd(t *testing.T) {
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev")

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	poll := api.NextPoll
	defer func() { api.NextPoll = poll }()
	api.NextPoll = 300 * time.Millisecond
	handler := (&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil)
	st.CreateProject("demo", "Demo", origin, "main")
	plan := `{"summary":"加一张表","approach":"新表加索引","tasks":[{"title":"建表","brief":"b","criteria":["当迁移后，应有表"],"checks":[{"criterion":1,"run":"go test ./internal/store"}]}]}`
	// The producer can only deliver a file. The host and API handle checking and retries.
	cmd := `case "$TASK_PROMPT" in
  *"包含禁止的字段"*) printf '%s' '` + plan + `' > "$INVESTIGATION_DIR/plan.json"; exit 1 ;;
  *) printf '%s' '` + strings.Replace(plan, `"title":"建表"`, `"title":"建表","bot":null`, 1) + `' > "$INVESTIGATION_DIR/plan.json" ;;
esac`
	if _, err := st.SaveCustomEngine(engine.CustomDef{Key: "fakeplanner", Command: cmd, Binary: "sh"}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.AddBot("demo", "plan", "方案", "fakeplanner"); err != nil {
		t.Fatal(err)
	}
	code, _ := st.CreateInvite()
	nodeDir := filepath.Join(tmp, "node")
	id, token, err := st.JoinSpace(code, "laptop", 1, nil, space.Detect())
	if err != nil {
		t.Fatal(err)
	}
	cfg := &space.Config{Server: "http://localhost", SpaceID: id, Token: token, Slots: 1}
	st.AssignSpace("demo", cfg.SpaceID)
	task, err := st.CreatePlanTask("demo", store.NewPlan{Title: "收藏后端", Brief: "要存库", Reason: "加表"})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	startNode(t, ctx, &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test",
		HTTP: &http.Client{Transport: cleanupTransport{handler}}, Log: log.New(io.Discard, "", 0)})
	deadline := time.Now().Add(40 * time.Second)
	for {
		got, _ := st.Task(task.ID)
		if got.State == "awaiting_approval" {
			if got.Plan == nil || got.Plan.Version != 1 || got.Plan.Plan.Summary != "加一张表" || len(got.Plan.Plan.Tasks) != 1 || got.ReworkCount != 0 {
				t.Fatalf("plan = %+v", got.Plan)
			}
			break
		}
		if got.State == "parked" || time.Now().After(deadline) {
			runs, _ := st.Runs(task.ID)
			var lines []string
			for _, r := range runs {
				l, _ := st.RunLog(r.ID, 30)
				lines = append(lines, l...)
			}
			t.Fatalf("plan task is %s (%s)\n%s", got.State, got.LastReport, strings.Join(lines, "\n"))
		}
		time.Sleep(150 * time.Millisecond)
	}
	runs, err := st.Runs(task.ID)
	if err != nil || len(runs) != 2 {
		t.Fatalf("want one failed draft and one successful repair: %+v, %v", runs, err)
	}
	cancel()
	if got := run(t, tmp, "git", "--git-dir", origin, "show", "main:README.md"); got != "hello" {
		t.Fatalf("README on main = %q", got)
	}
}
