package api_test

import (
	"encoding/json"
	"strings"
	"testing"

	"cadora/internal/store"
)

// scopeClient has two projects on one space: other's task runs, a second one of it queues, demo's task queues.
func scopeClient(t *testing.T) (c *client, mine, running, queued string) {
	t.Helper()
	c = queueClient(t)
	code, err := c.store.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	sp, _, err := c.store.JoinSpace(code, "VPS", 3, []string{"linux"}, store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	for _, p := range []string{"demo", "other"} {
		if err := c.store.AssignSpace(p, sp); err != nil {
			t.Fatal(err)
		}
	}
	bot := func(p string) string {
		bots, err := c.store.Bots(p)
		if err != nil {
			t.Fatal(err)
		}
		for _, b := range bots {
			if b.Role == "dev" {
				return b.ID
			}
		}
		t.Fatalf("no dev bot in %s", p)
		return ""
	}
	create := func(p, title string) string {
		task, err := c.store.CreateTask(p, store.NewTask{Title: title, Bot: bot(p)})
		if err != nil {
			t.Fatal(err)
		}
		return task.ID
	}
	running = create("other", "改造另一个项目的结算页面")
	if run, err := c.store.NextRun(sp); err != nil || run == nil || run.TaskID != running {
		t.Fatalf("other run = %+v %v", run, err)
	}
	return c, create("demo", "修通知开关"), running, create("other", "另一个项目的第二件事")
}

// cadora: T-801 C1
// The list, the board's data, the queue and the task detail with everything under it serve one project's
// tasks: another project's task is not found there, for reading or for changing.
func TestTaskQueriesServeOneProject(t *testing.T) {
	c, mine, running, queued := scopeClient(t)
	for _, path := range []string{"/tasks", "/queue"} {
		status, _, list := c.do("GET", "/api/v1/projects/demo"+path, "")
		if status != 200 || len(list) != 1 || list[0].(map[string]any)["id"] != mine {
			t.Fatalf("%s = %d %v", path, status, list)
		}
	}
	_, overview, _ := c.do("GET", "/api/v1/projects/demo/overview", "")
	board := overview["segments"].(map[string]any)["tasks"].(map[string]any)["data"].([]any)
	if len(board) != 1 || board[0].(map[string]any)["id"] != mine {
		t.Fatalf("board = %v", board)
	}
	if status, task, _ := c.do("GET", "/api/v1/tasks/"+mine+"?project=demo", ""); status != 200 || task["id"] != mine {
		t.Fatalf("own detail = %d %v", status, task)
	}
	for _, id := range []string{running, queued} {
		for _, sub := range []string{"", "/runs", "/verification", "/acceptance", "/rejections", "/usage", "/anomalies"} {
			if status, body, _ := c.do("GET", "/api/v1/tasks/"+id+sub+"?project=demo", ""); status != 404 {
				t.Errorf("GET %s%s in demo = %d %v, want 404", id, sub, status, body)
			}
		}
	}
	if status, _, _ := c.do("POST", "/api/v1/tasks/"+queued+"/actions/cancel?project=demo", `{}`); status != 404 {
		t.Errorf("cancel from demo = %d, want 404", status)
	}
	if got, err := c.store.Task(queued); err != nil || got.State == "canceled" {
		t.Fatalf("other's task was canceled from demo: %+v %v", got, err)
	}
}

// cadora: T-801 C2
// The spaces seen from demo: other's running and queued tasks are in none of its counts, and the slot
// other holds does not say which task it is.
func TestProjectSpacesCountOneProject(t *testing.T) {
	c, _, running, _ := scopeClient(t)
	status, _, list := c.do("GET", "/api/v1/spaces?project=demo", "")
	if status != 200 || len(list) != 1 {
		t.Fatalf("spaces = %d %v", status, list)
	}
	sp := list[0].(map[string]any)
	if ps := sp["projectSlots"].(map[string]any); ps["running"] != 0.0 || ps["otherProjects"] != 1.0 {
		t.Fatalf("projectSlots = %v", ps)
	}
	total := 0.0
	for _, v := range sp["bots"].([]any) {
		b := v.(map[string]any)
		if b["projectId"] != "demo" {
			t.Errorf("bot of another project: %v", b)
		}
		total += b["queued"].(float64)
	}
	if total != 1 {
		t.Errorf("queued = %v, want demo's 1", total)
	}
	if by, _ := sp["mergeSlots"].(map[string]any)["queuedByProject"].(map[string]any); by["other"] != nil {
		t.Errorf("merge queue of another project: %v", by)
	}
	raw, _ := json.Marshal(sp)
	if strings.Contains(string(raw), `"`+running+`"`) || strings.Contains(string(raw), "结算页面") {
		t.Errorf("another project's task is named: %s", raw)
	}
	// The all-projects list still says what runs where.
	_, _, list = c.do("GET", "/api/v1/spaces", "")
	if raw, _ := json.Marshal(list); !strings.Contains(string(raw), `"`+running+`"`) {
		t.Errorf("space management lost the running task: %s", raw)
	}
}
