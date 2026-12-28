package api_test

import (
	"net/url"
	"testing"

	"cadora/internal/store"
)

// cadora: T-800 C2
// Two projects with one task each: the list, the board's data (overview), the queue and the detail with
// everything under it hold only the asked project's task, and nothing can be changed across projects.
func TestTaskReadsStayInProject(t *testing.T) {
	c := queueClient(t)
	if _, err := c.store.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	ids := map[string]string{}
	for _, p := range []string{"demo", "other"} {
		status, task, _ := c.do("POST", "/api/v1/projects/"+p+"/tasks", `{"title":"`+p+` 的改进任务"}`)
		if status != 200 || task["projectId"] != p {
			t.Fatalf("create in %s = %d %v", p, status, task)
		}
		ids[p] = task["id"].(string)
	}
	for p, foreign := range map[string]string{"demo": ids["other"], "other": ids["demo"]} {
		for _, path := range []string{"/tasks", "/queue"} {
			status, _, list := c.do("GET", "/api/v1/projects/"+p+path, "")
			if status != 200 || len(list) != 1 || list[0].(map[string]any)["id"] != ids[p] {
				t.Fatalf("%s%s = %d %v", p, path, status, list)
			}
		}
		_, overview, _ := c.do("GET", "/api/v1/projects/"+p+"/overview", "")
		tasks := overview["segments"].(map[string]any)["tasks"].(map[string]any)["data"].([]any)
		if len(tasks) != 1 || tasks[0].(map[string]any)["id"] != ids[p] {
			t.Fatalf("%s board = %v", p, tasks)
		}
		if status, task, _ := c.do("GET", "/api/v1/tasks/"+ids[p]+"?project="+p, ""); status != 200 || task["id"] != ids[p] {
			t.Fatalf("own detail in %s = %d %v", p, status, task)
		}
		for _, sub := range []string{"", "/runs", "/verification", "/acceptance", "/rejections", "/usage", "/anomalies"} {
			if status, body, _ := c.do("GET", "/api/v1/tasks/"+foreign+sub+"?project="+p, ""); status != 404 {
				t.Errorf("GET %s%s in %s = %d %v, want 404", foreign, sub, p, status, body)
			}
		}
		if status, _, _ := c.do("PATCH", "/api/v1/tasks/"+foreign+"?project="+p, `{"priority":"low"}`); status != 404 {
			t.Errorf("PATCH %s in %s = %d, want 404", foreign, p, status)
		}
		if status, _, _ := c.do("POST", "/api/v1/tasks/"+foreign+"/actions/cancel?project="+p, `{}`); status != 404 {
			t.Errorf("cancel %s in %s = %d, want 404", foreign, p, status)
		}
	}
	for p, id := range ids {
		got, err := c.store.Task(id)
		if err != nil || got.State == "canceled" || got.Priority != "medium" || got.ProjectID != p {
			t.Fatalf("%s was changed from another project: %+v %v", id, got, err)
		}
	}
	// 「未知」 names no project.
	if status, _, _ := c.do("GET", "/api/v1/tasks/T-404?project="+url.QueryEscape(store.UnknownProject), ""); status != 404 {
		t.Errorf("unknown project = %d, want 404", status)
	}
}
