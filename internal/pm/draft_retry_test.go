package pm

import (
	"database/sql"
	"encoding/json"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"cadora/internal/provider"
	"cadora/internal/store"
)

const retryDraft = `{"summary":"加账单导出","tasks":[{"title":"导出账单","duplicate_ok":true,"criteria":["当导出时，应包含全部账单"]}]}`

func draftDatabase(t *testing.T, path string) *sql.DB {
	t.Helper()
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { db.Close() })
	return db
}

func execDraftSQL(t *testing.T, db *sql.DB, query string) {
	t.Helper()
	if _, err := db.Exec(query); err != nil {
		t.Fatal(err)
	}
}

func TestDraftFinishFailureRollsBackAndButtonRetryReturnsOriginal(t *testing.T) {
	path := filepath.Join(t.TempDir(), "draft.db")
	st, _ := opsSetupAt(t, path)
	db := draftDatabase(t, path)
	tl := toolset(st, "demo", "")
	d := call(t, tl, "propose_tasks", json.RawMessage(retryDraft))
	decision, draft := d["decision"].(string), d["draft"].(string)
	execDraftSQL(t, db, `CREATE TRIGGER fail_draft_finish BEFORE UPDATE OF body ON messages
		WHEN json_extract(NEW.body,'$.draftResult') IS NOT NULL
		BEGIN SELECT RAISE(ABORT,'draft finish failed'); END`)
	_, click, err := st.DecideWithReply(decision, "build")
	if err != nil || click == nil {
		t.Fatalf("click: %v, %v", click, err)
	}
	a := New(st, provider.Mock{})
	a.Handle(click)
	a.Wait()
	if tasks, err := st.Tasks("demo"); err != nil || len(tasks) != 0 {
		t.Fatalf("failed finish left tasks: %v, %v", tasks, err)
	}
	messages, err := st.Messages("pm:demo")
	if err != nil {
		t.Fatal(err)
	}
	var retryID string
	for _, m := range messages {
		if m.Body["retryOf"] == click.ID && m.Body["replyStatus"] == "error" {
			retryID = m.ID
		}
	}
	if retryID == "" {
		t.Fatal("button confirmation did not offer a retry")
	}
	execDraftSQL(t, db, "DROP TRIGGER fail_draft_finish")
	retry, err := st.ClaimPMRetry("pm:demo", retryID)
	if err != nil {
		t.Fatal(err)
	}
	a.Handle(retry)
	a.Wait()
	tasks, err := st.Tasks("demo")
	if err != nil || len(tasks) != 1 {
		t.Fatalf("button retry: %v, %v", tasks, err)
	}
	id := tasks[0].ID
	if _, err := st.TaskAction(id, "cancel"); err != nil {
		t.Fatal(err)
	}
	for _, args := range []map[string]any{{}, {"draft": draft}} {
		got := call(t, toolset(st, "demo", ""), "confirm_draft", args)
		if items, ok := got["created"].([]any); !ok || len(items) != 1 || items[0].(map[string]any)["ID"] != id {
			t.Fatalf("verbal retry: %v, want %s", got, id)
		}
	}
	replayed, reply, err := st.DecideWithReply(decision, "build")
	if err != nil || reply != nil || replayed.PMAnswer == nil || !reflect.DeepEqual(replayed.TaskIDs, []string{id}) {
		t.Fatalf("button replay: %v, %v, %v", replayed, reply, err)
	}
	if tasks, err := st.Tasks("demo"); err != nil || len(tasks) != 1 {
		t.Fatalf("confirmation replay left tasks: %v, %v", tasks, err)
	}
}

func TestConcurrentDraftBuildsAcrossStores(t *testing.T) {
	path := filepath.Join(t.TempDir(), "draft.db")
	st, _ := opsSetupAt(t, path)
	tl := toolset(st, "demo", "")
	d := call(t, tl, "propose_tasks", json.RawMessage(retryDraft))
	m, err := st.PMDraftByDecision("demo", d["decision"].(string))
	if err != nil || m == nil {
		t.Fatalf("read draft: %v, %v", m, err)
	}
	other, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { other.Close() })

	start, results := make(chan struct{}), make(chan string, 2)
	for _, s := range []*store.Store{st, other} {
		go func() {
			<-start
			out, _ := toolset(s, "demo", "").buildDraft(m)
			results <- out
		}()
	}
	close(start)
	first, second := <-results, <-results
	if first != second || !strings.Contains(first, `"ID":"T-`) {
		t.Fatalf("different build results: %s and %s", first, second)
	}
	tasks, err := st.Tasks("demo")
	if err != nil || len(tasks) != 1 {
		t.Fatalf("concurrent confirmation left tasks: %v, %v", tasks, err)
	}
	runs, err := st.Runs(tasks[0].ID)
	if err != nil || len(runs) != 1 {
		t.Fatalf("concurrent confirmation dispatched runs: %v, %v", runs, err)
	}
	// A separate draft can match an existing task and independently build
	// another task with the same title when the user explicitly requests it.
	d = call(t, tl, "propose_tasks", json.RawMessage(`{"summary":"核对并另建账单导出","no_journey_reason":"互不相关","tasks":[
		{"title":"导出账单","criteria":["当导出时，应包含全部账单"]},
		{"title":"导出账单","duplicate_ok":true,"criteria":["当导出时，应包含全部账单"]}
	]}`))
	out, _ := tl.confirm("{}")
	if !strings.Contains(out, `"notCreated":`) || !strings.Contains(out, `"ID":"T-`) {
		t.Fatalf("explicit additional task: %s", out)
	}
	m, err = st.PMDraftByDecision("demo", d["decision"].(string))
	if err != nil || m == nil {
		t.Fatalf("read mixed draft result: %v, %v", m, err)
	}
	entries, err := store.PMDraftEntries(m)
	if err != nil || len(entries) != 2 || entries[0].Existing == nil || entries[1].Created == nil ||
		entries[0].Existing.ID != tasks[0].ID || entries[1].Created.ID == tasks[0].ID {
		t.Fatalf("wrong draft entry mapping: %s, %v", out, err)
	}
	if tasks, err := st.Tasks("demo"); err != nil || len(tasks) != 2 {
		t.Fatalf("explicit additional task: %v, %v", tasks, err)
	}
}

func TestCreateTasksDoesNotProceedAfterDuplicateReadError(t *testing.T) {
	path := filepath.Join(t.TempDir(), "draft.db")
	st, _ := opsSetupAt(t, path)
	db := draftDatabase(t, path)
	tl := toolset(st, "demo", "")
	raw := `{"summary":"加账单导出","tasks":[{"title":"导出账单","criteria":["当导出时，应包含全部账单"]}]}`
	call(t, tl, "propose_tasks", json.RawMessage(raw))
	execDraftSQL(t, db, "ALTER TABLE tasks RENAME COLUMN last_report TO hidden_last_report")
	for _, tool := range []string{"create_tasks", "confirm_draft"} {
		args := raw
		if tool == "confirm_draft" {
			args = "{}"
		}
		out, _ := tl.run(tool, args)
		if !strings.Contains(out, "读取任务查重失败") || !strings.Contains(out, `"retryable":true`) {
			t.Fatalf("%s: %s", tool, out)
		}
	}
	execDraftSQL(t, db, "ALTER TABLE tasks RENAME COLUMN hidden_last_report TO last_report")
	if tasks, err := st.Tasks("demo"); err != nil || len(tasks) != 0 {
		t.Fatalf("failed duplicate read left tasks: %v, %v", tasks, err)
	}
	if out, _ := tl.confirm("{}"); !strings.Contains(out, `"ID":"T-`) {
		t.Fatalf("retry after read recovered: %s", out)
	}
}
