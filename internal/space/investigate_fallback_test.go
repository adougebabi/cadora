package space_test

import (
	"context"
	"encoding/json"
	"io"
	"log"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/space"
	"cadora/internal/store"
)

// runInvestigationScript runs one investigation whose engine is the given shell script, and returns the finished task and
// the messages of the PM chat and the project group.
func runInvestigationScript(t *testing.T, script string) (model.Task, []model.Message) {
	t.Helper()
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main")

	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 300 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	t.Cleanup(srv.Close)
	st.CreateProject("demo", "Demo", origin, "main")
	st.UpdateBot("demo-design-1", store.BotPatch{Enabled: ptr(false)})
	st.UpdateBot("demo-dev-1", store.BotPatch{Enabled: ptr(false)})
	st.AddBot("demo", "dev", "脚本开发", "script")
	code, _ := st.CreateInvite()
	nodeDir := filepath.Join(tmp, "node")
	cfg, err := space.Join(nodeDir, srv.URL, code, "laptop", 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	st.AssignSpace("demo", cfg.SpaceID)

	msg, _ := st.PostUserMessage("pm:demo", "我经常加载超时，分析下", "")
	task, err := st.StartInvestigation("demo", store.NewInvestigation{Question: script, Conversation: "pm:demo", Message: msg.ID})
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		(&space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)}).Run(ctx)
	}()
	defer func() { cancel(); <-stopped }()
	deadline := time.Now().Add(40 * time.Second)
	for {
		got, _ := st.Task(task.ID)
		runsOf, _ := st.Runs(task.ID)
		var ms []model.Message
		for _, conv := range []string{"pm:demo", "group:demo"} {
			m, _ := st.Messages(conv)
			ms = append(ms, m...)
		}
		// Done and routed, or sent back after a failed run.
		if (got.State == "done" && hasRouted(ms)) || strings.HasPrefix(got.LastReport, "调查没做完") {
			return *got, ms
		}
		if time.Now().After(deadline) {
			var lines []string
			if len(runsOf) > 0 {
				lines, _ = st.RunLog(runsOf[0].ID, 30)
			}
			t.Fatalf("investigation is %s (%s)\n%s", got.State, got.LastReport, strings.Join(lines, "\n"))
		}
		time.Sleep(50 * time.Millisecond)
	}
}

func hasRouted(ms []model.Message) bool {
	for _, m := range ms {
		if m.Kind == "investigation" && m.Body["routed"] != nil {
			return true
		}
	}
	return false
}

// C1/C2: the report directory handed to the bot is under the work root and writable; a bot that still leaves
// report.json in its working directory has it read, its evidence uploaded, and the conclusion reported.
func TestInvestigationReportInWorkDir(t *testing.T) {
	report := `{"conclusion":"慢在 /api/history","evidence_level":"machine","evidence":[{"file":"evidence/slow.txt","note":"慢请求"}]}`
	script := `case "$INVESTIGATION_DIR" in */work/*-investigation) ;; *) exit 4;; esac; test -w "$INVESTIGATION_DIR/evidence" || exit 3; mkdir -p evidence; echo 'GET /api/history 12s' > evidence/slow.txt; printf '%s' '` + report + `' > report.json; echo 查完了`
	task, ms := runInvestigationScript(t, script)
	if task.State != "done" {
		t.Fatalf("task = %s (%s)", task.State, task.LastReport)
	}
	var card *model.Message
	for i := range ms {
		if ms[i].Kind == "investigation" {
			card = &ms[i]
		}
	}
	if card == nil {
		t.Fatal("no investigation card")
	}
	raw, _ := json.Marshal(card.Body["report"])
	var rep model.Investigation
	json.Unmarshal(raw, &rep)
	if rep.Conclusion != "慢在 /api/history" || len(rep.Evidence) != 1 || rep.Evidence[0].Artifact == "" {
		t.Fatalf("report = %+v", rep)
	}
}

// C3: no report.json anywhere — the failure reason is one short sentence, not the bot's long write-up.
func TestInvestigationMissingReportShortReason(t *testing.T) {
	long := strings.Repeat("这是很长的一段调查结论。", 60)
	task, ms := runInvestigationScript(t, `echo '`+long+`'`)
	if task.State == "done" {
		t.Fatal("an investigation without a report must not finish")
	}
	if strings.Contains(task.LastReport, "很长的一段调查结论") {
		t.Fatalf("last report carries the write-up: %q", task.LastReport)
	}
	for _, m := range ms {
		if m.Kind == "result" {
			if d, _ := m.Body["detail"].(string); strings.Contains(d, "很长的一段调查结论") || !strings.Contains(d, "没有写出 report.json") {
				t.Fatalf("result detail = %q", d)
			}
		}
	}
}
