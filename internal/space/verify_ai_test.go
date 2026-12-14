package space_test

import (
	"context"
	"io"
	"log"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/engine"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/space"
	"cadora/internal/store"
)

// The AI verify bot judges the criteria no check covers: a pass with evidence proves one, a fail sends the
// task back to its dev bot with the reason, and the task branch is left as it was.
func TestAIVerifyBotJudgesUncheckedCriteria(t *testing.T) {
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev") // new task branches start from dev

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 300 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()
	st.CreateProject("demo", "Demo", origin, "main")
	st.SaveSettings("demo", []byte(`{"designStage":false}`))
	st.UpdateBot("demo-design-1", store.BotPatch{Enabled: ptr(false)})
	st.UpdateBot("demo-dev-1", store.BotPatch{Enabled: ptr(false)})
	dev, _ := st.AddBot("demo", "dev", "脚本开发", "script")
	// The verify bot's "engine": writes a verdict (C1 passes with a screenshot, C2 fails) and tries to change
	// the repository, which must not stick.
	verdict := `{"criteria":[{"id":"C1","status":"pass","reason":"hello.txt 里是 hi","evidence":["evidence/c1.png"]},` +
		`{"id":"C2","status":"fail","reason":"首页没有问候语：打开 / 只看到空白"}]}`
	cmd := `sh -c 'printf "\x89PNG fake" > "$INVESTIGATION_DIR/evidence/c1.png"; echo dirty > hello.txt; printf "%s" '"'"'` + verdict + `'"'"' > "$INVESTIGATION_DIR/verdict.json"'`
	if _, err := st.SaveCustomEngine(engine.CustomDef{Key: "fakejudge", Command: cmd, Binary: "sh"}); err != nil {
		t.Fatal(err)
	}
	key := "fakejudge"
	if _, err := st.UpdateBot("demo-verify-1", store.BotPatch{Engine: &key}); err != nil {
		t.Fatal(err)
	}
	code, _ := st.CreateInvite()
	nodeDir := filepath.Join(tmp, "node")
	cfg, err := space.Join(nodeDir, srv.URL, code, "laptop", 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", cfg.SpaceID)
	task, err := st.CreateTask("demo", store.NewTask{Title: "Hello", Brief: "echo hi > hello.txt", Bot: dev.ID,
		Criteria: []model.Criterion{{Text: "当打开 hello.txt 时，应看到 hi"}, {Text: "当打开首页时，应看到问候语"}}})
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	node := &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)}
	done := make(chan error, 1)
	go func() { done <- node.Run(ctx) }()
	defer func() {
		cancel()
		if err := <-done; err != nil {
			t.Errorf("node stopped: %v", err)
		}
	}()
	deadline := time.Now().Add(60 * time.Second)
	var got *model.Task
	for {
		got, _ = st.Task(task.ID)
		if got.AcceptanceResult != nil && got.AcceptanceResult.State == "failed" {
			break
		}
		if got.State == "parked" || time.Now().After(deadline) {
			runs, _ := st.Runs(task.ID)
			var lines []string
			for _, r := range runs {
				l, _ := st.RunLog(r.ID, 30)
				lines = append(lines, l...)
			}
			t.Fatalf("task is %s (%s, %s)\n%s", got.State, got.ParkedReason, got.LastReport, strings.Join(lines, "\n"))
		}
		time.Sleep(150 * time.Millisecond)
	}
	cancel()
	if got.Criteria[0].Status != "pass" || got.Criteria[1].Status != "fail" {
		t.Fatalf("criteria = %+v", got.Criteria)
	}
	if !strings.Contains(got.LastReport, "首页没有问候语") {
		t.Fatalf("the dev bot gets the reason: %q", got.LastReport)
	}
	ms, _ := st.Messages("group:demo")
	shot := false
	for _, m := range ms {
		if ev, ok := m.Body["evidence"].([]any); ok {
			for _, e := range ev {
				if e.(map[string]any)["label"] == "C1 证据" {
					shot = true
				}
			}
		}
	}
	if !shot {
		t.Fatal("the verify bot's screenshot is on the result card")
	}
	// The verify bot changed nothing on the task branch.
	if out := run(t, tmp, "git", "--git-dir", origin, "show", "cadora/"+task.ID+":hello.txt"); out != "hi" {
		t.Fatalf("hello.txt on the task branch = %q", out)
	}
}
