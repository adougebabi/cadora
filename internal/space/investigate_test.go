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

// An investigation runs on a space, writes report.json and evidence, leaves the repository alone, and the
// report comes back as a card with its evidence uploaded and its confident proposal made into a task.
func TestInvestigationEndToEnd(t *testing.T) {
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
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 300 * time.Millisecond
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()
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

	// The script engine runs the brief as a shell script: the "## …" headings are comments, and the
	// question line is the investigation itself.
	report := `{"conclusion":"慢在 /api/history","evidence_level":"machine",` +
		`"evidence":[{"file":"evidence/slow.txt","note":"慢请求"},{"file":"../../escape.txt","note":"不在输出目录"}],` +
		`"proposals":[{"title":"给 history 加索引","brief":"加索引","criteria":["当……时，应……"],"confidence":"high"}],` +
		`"memories":["日志在 /var/log/app"]}`
	script := `mkdir -p "$INVESTIGATION_DIR/evidence"; echo 'GET /api/history 12s' > "$INVESTIGATION_DIR/evidence/slow.txt"; echo changed > README.md; printf '%s' '` + report + `' > "$INVESTIGATION_DIR/report.json"; echo 查完了`
	msg, _ := st.PostUserMessage("pm:demo", "我经常加载超时，分析下", "")
	task, err := st.StartInvestigation("demo", store.NewInvestigation{Question: script, Conversation: "pm:demo", Message: msg.ID})
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go (&space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)}).Run(ctx)
	deadline := time.Now().Add(40 * time.Second)
	var card *model.Message
	for {
		got, err := st.Task(task.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got.State == "done" {
			// Routing updates the card after the transaction marking the task done.
			ms, err := st.Messages("pm:demo")
			if err != nil {
				t.Fatal(err)
			}
			for i := range ms {
				if ms[i].Kind == "investigation" && ms[i].Body["taskId"] == task.ID {
					card = &ms[i]
					break
				}
			}
			if card != nil && card.Body["routed"] != nil {
				break
			}
			if time.Now().After(deadline) {
				t.Fatalf("investigation %s finished without routing its report: %+v", task.ID, card)
			}
		} else if got.State == "parked" || time.Now().After(deadline) {
			runs, _ := st.Runs(task.ID)
			var lines []string
			if len(runs) > 0 {
				lines, _ = st.RunLog(runs[0].ID, 30)
			}
			t.Fatalf("investigation is %s (%s, %s)\n%s", got.State, got.ParkedReason, got.LastReport, strings.Join(lines, "\n"))
		}
		time.Sleep(150 * time.Millisecond)
	}
	cancel()

	raw, _ := json.Marshal(card.Body["report"])
	var rep model.Investigation
	json.Unmarshal(raw, &rep)
	if rep.Conclusion != "慢在 /api/history" || len(rep.Evidence) != 2 {
		t.Fatalf("report = %+v", rep)
	}
	if rep.Evidence[0].Artifact == "" || rep.Evidence[1].Artifact != "" {
		t.Fatalf("only evidence inside the output directory is uploaded: %+v", rep.Evidence)
	}
	path, _, err := st.Artifact(rep.Evidence[0].Artifact)
	if data, _ := os.ReadFile(path); err != nil || !strings.Contains(string(data), "12s") {
		t.Fatalf("evidence artifact: %v %q", err, data)
	}
	routed, _ := card.Body["routed"].(map[string]any)
	tasks, _ := routed["tasks"].([]any)
	if len(tasks) != 1 {
		t.Fatalf("routed = %+v", card.Body["routed"])
	}
	// Nothing was pushed: the target branch still has the original README.
	if got := run(t, tmp, "git", "--git-dir", origin, "show", "main:README.md"); got != "hello" {
		t.Fatalf("README on main = %q", got)
	}
}
