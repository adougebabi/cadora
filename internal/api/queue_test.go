package api_test

import (
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/store"
)

type handlerTransport struct{ http.Handler }

func (h handlerTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	return rec.Result(), nil
}

// queueClient serves an empty project "demo" (with its dev bot demo-dev-1) and logs in.
func queueClient(t *testing.T) *client {
	t.Helper()
	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if _, err := st.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetPassword("me", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	return loggedInQueueClient(t, st)
}

func loggedInQueueClient(t *testing.T, st *store.Store) *client {
	t.Helper()
	hub := events.New()
	st.OnChange = hub.Publish
	handler := (&api.Server{Store: st, Events: hub, DataDir: t.TempDir()}).Handler(nil)
	jar, _ := cookiejar.New(nil)
	c := &client{t: t, store: st, base: "http://localhost", http: &http.Client{Jar: jar, Transport: handlerTransport{handler}}}
	c.login()
	return c
}

func ids(list []any) string {
	parts := make([]string, len(list))
	for i, e := range list {
		m := e.(map[string]any)
		parts[i] = m["id"].(string) + "(" + m["priority"].(string)[:1] + ")"
	}
	return strings.Join(parts, " ")
}

func TestQueueOverHTTP(t *testing.T) {
	c := queueClient(t)
	create := func(body string) map[string]any {
		t.Helper()
		code, task, _ := c.do("POST", "/api/v1/projects/demo/tasks", body)
		if code != 200 {
			t.Fatalf("create %s: %d %v", body, code, task)
		}
		return task
	}
	queue := func() string {
		t.Helper()
		code, _, list := c.do("GET", "/api/v1/projects/demo/queue", "")
		if code != 200 {
			t.Fatalf("queue: %d", code)
		}
		for i, e := range list {
			if pos := e.(map[string]any)["queuePos"].(float64); int(pos) != i+1 {
				t.Fatalf("queuePos must be 1..n: %v", list)
			}
		}
		return ids(list)
	}

	// C1: priority and size are stored as given and read back from the task detail.
	create(`{"title":"a","bot":"demo-dev-1","priority":"low","size":"large"}`)
	_, got, _ := c.do("GET", "/api/v1/tasks/T-1", "")
	if got["priority"] != "low" || got["size"] != "large" || got["queuePos"] != 1.0 {
		t.Fatalf("C1: %v", got)
	}
	t.Logf("C1 T-1 detail   → priority=%v size=%v queuePos=%v", got["priority"], got["size"], got["queuePos"])

	// C4: neither given → medium/medium, no error.
	create(`{"title":"b","bot":"demo-dev-1"}`)
	_, got, _ = c.do("GET", "/api/v1/tasks/T-2", "")
	if got["priority"] != "medium" || got["size"] != "medium" {
		t.Fatalf("C4: %v", got)
	}
	t.Logf("C4 T-2 detail   → priority=%v size=%v queuePos=%v", got["priority"], got["size"], got["queuePos"])

	// C2: creation order within a priority.
	create(`{"title":"c","bot":"demo-dev-1","priority":"high"}`)
	create(`{"title":"d","bot":"demo-dev-1","priority":"medium"}`)
	create(`{"title":"e","bot":"demo-dev-1","priority":"low"}`)
	if q := queue(); q != "T-3(h) T-2(m) T-4(m) T-1(l) T-5(l)" {
		t.Fatalf("C2: %s", q)
	}
	t.Logf("C2 after 5 new  → %s", queue())

	// C3: move to place k returns the whole queue; reading it again agrees.
	code, _, moved := c.do("POST", "/api/v1/tasks/T-1/move", `{"position":2}`)
	if code != 200 || ids(moved) != "T-3(h) T-1(l) T-2(m) T-4(m) T-5(l)" {
		t.Fatalf("C3 move: %d %s", code, ids(moved))
	}
	if q := queue(); q != ids(moved) {
		t.Fatalf("C3 read back %s, move returned %s", q, ids(moved))
	}
	t.Logf("C3 T-1 → 2      → %s", queue())
	code, _, moved = c.do("POST", "/api/v1/tasks/T-5/move", `{"top":true}`)
	if code != 200 || ids(moved) != "T-5(l) T-3(h) T-1(l) T-2(m) T-4(m)" {
		t.Fatalf("C3 top: %d %s", code, ids(moved))
	}
	t.Logf("C3 T-5 → top    → %s", queue())
	if _, got, _ = c.do("GET", "/api/v1/tasks/T-4", ""); got["queuePos"] != 5.0 {
		t.Fatalf("C3 detail position: %v", got["queuePos"])
	}

	// The manual order sticks: a new task and a priority change leave it alone.
	create(`{"title":"f","bot":"demo-dev-1","priority":"high"}`)
	if code, _, _ := c.do("PATCH", "/api/v1/tasks/T-1", `{"priority":"high"}`); code != 200 {
		t.Fatalf("patch: %d", code)
	}
	if q := queue(); q != "T-5(l) T-3(h) T-1(h) T-6(h) T-2(m) T-4(m)" {
		t.Fatalf("manual order changed: %s", q)
	}
	t.Logf("new high + T-1 prio→high → %s", queue())

	for _, bad := range []string{`{"title":"x","bot":"demo-dev-1","priority":"urgent"}`, `{"title":"x","bot":"demo-dev-1","size":"huge"}`} {
		if code, _, _ := c.do("POST", "/api/v1/projects/demo/tasks", bad); code != 400 {
			t.Fatalf("%s: %d, want 400", bad, code)
		}
	}
	if code, _, _ := c.do("POST", "/api/v1/tasks/T-1/move", `{"position":0}`); code != 400 {
		t.Fatalf("position 0: %d, want 400", code)
	}
}

func TestTaskWaitingReasonsOverHTTP(t *testing.T) {
	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if _, err := st.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	if err := st.SetPassword("me", "correct horse battery"); err != nil {
		t.Fatal(err)
	}
	code, _ := st.CreateInvite()
	sp, _, err := st.JoinSpace(code, "VPS", 1, []string{"linux"}, store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}
	c := loggedInQueueClient(t, st)

	detailWaiting := func(id string) string {
		t.Helper()
		status, got, _ := c.do("GET", "/api/v1/tasks/"+id, "")
		if status != 200 {
			t.Fatalf("GET /api/v1/tasks/%s: %d", id, status)
		}
		v, _ := got["waiting"].(string)
		return v
	}

	t1, _ := st.CreateTask("demo", store.NewTask{Title: "A", Bot: "demo-dev-1", Areas: []string{"web/src/pages/"}})
	t2, _ := st.CreateTask("demo", store.NewTask{Title: "B", Bot: "demo-dev-1", Areas: []string{"web/src/pages/"}})
	t3, _ := st.CreateTask("demo", store.NewTask{Title: "C", Bot: "demo-dev-1", Areas: []string{"internal/"}})
	codexBot, _ := st.AddBot("demo", "dev", "Codex", "codex")
	t4, _ := st.CreateTask("demo", store.NewTask{Title: "D", Bot: codexBot.ID, Areas: []string{"cmd/"}})
	st.MoveTask(t1.ID, 1)

	if run, err := st.NextRun(sp); err != nil || run == nil || run.TaskID != t1.ID {
		t.Fatalf("start t1: %v %+v", err, run)
	}
	// T-100: the project task list and detail expose the same dispatch rank.
	status, _, tasks := c.do("GET", "/api/v1/projects/demo/tasks", "")
	if status != 200 || len(tasks) != 4 {
		t.Fatalf("tasks: %d %v", status, tasks)
	}
	for _, row := range tasks {
		item := row.(map[string]any)
		id := item["id"].(string)
		_, detail, _ := c.do("GET", "/api/v1/tasks/"+id, "")
		if item["queueRank"] != detail["queueRank"] || item["waiting"] != detail["waiting"] {
			t.Fatalf("%s queue differs: list %v, detail %v", id, item, detail)
		}
		if (id == t1.ID) != (item["queueRank"] == nil) {
			t.Fatalf("%s unexpected rank: %v", id, item["queueRank"])
		}
	}
	// C1: overlap
	if w := detailWaiting(t2.ID); !strings.Contains(w, "改动范围重叠") || !strings.Contains(w, t1.ID) {
		t.Fatalf("C1 HTTP detail waiting = %q", w)
	}
	// C2: full slots
	if w := detailWaiting(t3.ID); !strings.Contains(w, "槽位已满") {
		t.Fatalf("C2 HTTP detail waiting = %q", w)
	}
	// C3: the bound space cannot run the engine.
	if w := detailWaiting(t4.ID); !strings.Contains(w, "空间「VPS」的引擎「Codex」不可用：空间未报告此引擎可用") {
		t.Fatalf("C3 HTTP detail waiting = %q", w)
	}
	// C4: once t3 gets a slot and starts running, its waiting reason is cleared.
	if _, err := st.SetSlots(sp, 2); err != nil {
		t.Fatal(err)
	}
	if run, err := st.NextRun(sp); err != nil || run == nil || run.TaskID != t3.ID {
		t.Fatalf("start t3: %v %+v", err, run)
	}
	if w := detailWaiting(t3.ID); w != "" {
		t.Fatalf("C4 HTTP detail waiting after start = %q, want empty", w)
	}
}

// The skip-design action records the signed-in user (T-20, C4).
func TestSkipDesignRecordsUser(t *testing.T) {
	c := queueClient(t)
	code, task, _ := c.do("POST", "/api/v1/projects/demo/tasks", `{"title":"收藏夹页面","bot":"demo-dev-1","design":true,"designReason":"有新页面，先出原型"}`)
	if code != 200 || task["designReason"] != "有新页面，先出原型" {
		t.Fatalf("create: %d %v", code, task)
	}
	gate, _ := task["skipDesign"].(map[string]any)
	if gate == nil || gate["allowed"] != true {
		t.Fatalf("gate: %v", task["skipDesign"])
	}
	id := task["id"].(string)
	code, got, _ := c.do("POST", "/api/v1/tasks/"+id+"/actions/skip_design", "")
	rec, _ := got["designSkip"].(map[string]any)
	if code != 200 || got["state"] != "ready" || rec == nil || rec["by"] != "me" || rec["at"] == nil {
		t.Fatalf("skip: %d %v", code, got)
	}
	if code, _, _ := c.do("POST", "/api/v1/tasks/"+id+"/actions/skip_design", ""); code != 409 {
		t.Fatalf("second skip: %d", code)
	}
}

func TestDispatchParentHTTP(t *testing.T) {
	c := queueClient(t)
	const path = "/api/v1/projects/demo/tasks"
	code, first, _ := c.do("POST", path, `{"tasks":[{"title":"独立任务"}]}`)
	if code != 200 || first["tasks"].([]any)[0].(map[string]any)["parentId"] != nil {
		t.Fatalf("single: %d %v", code, first)
	}
	code, batch, _ := c.do("POST", path, `{"title":"交互优化批次","tasks":[{"title":"侧栏折叠","module":"导航"},{"title":"看板排序","module":"看板","deps":["侧栏折叠"]}]}`)
	if code != 200 {
		t.Fatalf("batch: %d %v", code, batch)
	}
	code, childDetail, _ := c.do("GET", "/api/v1/tasks/T-4", "")
	deps, _ := childDetail["deps"].([]any)
	if code != 200 || childDetail["module"] != "看板" || len(deps) != 1 || deps[0] != "T-3" {
		t.Fatal(code, childDetail)
	}
	for _, child := range batch["tasks"].([]any) {
		if child.(map[string]any)["parentId"] != "T-2" {
			t.Fatalf("batch: %v", batch)
		}
	}
	code, patch, _ := c.do("PATCH", "/api/v1/tasks/T-1", `{"parentId":"T-2"}`)
	if code != 200 || patch["parentId"] != "T-2" {
		t.Fatalf("patch: %d %v", code, patch)
	}
	_, detail, _ := c.do("GET", "/api/v1/tasks/T-1", "")
	_, _, board := c.do("GET", path, "")
	if detail["parentId"] != "T-2" || len(board) != 4 {
		t.Fatalf("detail: %v board: %v", detail, board)
	}
	for _, row := range board {
		task := row.(map[string]any)
		if task["id"] != "T-2" && task["parentId"] != "T-2" {
			t.Fatalf("board: %v", task)
		}
	}
	for _, id := range []string{"T-1", "T-2", "T-3"} {
		if code, _, _ := c.do("PATCH", "/api/v1/tasks/"+id, `{"parentId":"T-1"}`); code < 400 {
			t.Fatalf("nested %s", id)
		}
	}
}

func TestSlotSharesHTTP(t *testing.T) {
	c := queueClient(t)
	code, p, _ := c.do("GET", "/api/v1/projects/demo/slot-shares", "")
	if code != 200 || p["total"] != 0.0 || p["eligible"] != 0.0 || len(p["bots"].([]any)) == 0 {
		t.Fatal(code, p)
	}
	code, _, _ = c.do("GET", "/api/v1/projects/missing/slot-shares", "")
	if code != 404 {
		t.Fatal(code)
	}
}
