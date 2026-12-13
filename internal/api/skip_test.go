package api_test

import (
	"strings"
	"testing"

	"cadora/internal/store"
)

func TestSkipOverHTTP(t *testing.T) {
	for _, source := range []string{"详情菜单", "决策卡片"} {
		t.Run(source, func(t *testing.T) {
			c := queueClient(t)
			s := c.store
			code, _ := s.CreateInvite()
			sp, _, err := s.JoinSpace(code, "VPS", 1, []string{"linux"}, store.Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude", "script"}})
			if err != nil {
				t.Fatal(err)
			}
			s.AssignSpace("demo", sp)
			task, err := s.CreateTask("demo", store.NewTask{Title: "验收中断", Bot: "demo-dev-1"})
			if err != nil {
				t.Fatal(err)
			}
			base := "/api/v1/tasks/" + task.ID
			for _, result := range []store.RunResult{{Outcome: "succeeded", Commits: 1, FilesChanged: 1}, {Outcome: "failed", Summary: "验收环境启动失败"}} {
				run, err := s.NextRun(sp)
				if err != nil || run == nil {
					t.Fatalf("run: %v %+v", err, run)
				}
				if err := s.FinishRun(sp, run.RunID, result); err != nil {
					t.Fatal(err)
				}
			}
			if status, body, _ := c.do("GET", base, ""); status != 200 || body["canSkip"] != true || body["state"] != "parked" {
				t.Fatalf("parked: %d %v", status, body)
			}
			path, payload := base+"/actions/skip", ""
			if source == "决策卡片" {
				ds, err := s.Decisions("open")
				if err != nil || len(ds) != 1 {
					t.Fatalf("decisions: %v %+v", err, ds)
				}
				path, payload = "/api/v1/decisions/"+ds[0].ID+"/choose", `{"option":"skip"}`
			}
			if status, body, _ := c.do("POST", path, payload); status != 200 || body["stepSkip"] == nil && body["stepSkips"] == nil {
				t.Fatalf("skip: %d %v", status, body)
			}
			_, body, _ := c.do("GET", base, "")
			if body["canSkip"] != false || body["state"] != "awaiting_merge" || body["skipReason"] == "" {
				t.Fatalf("after: %v", body)
			}
			_, _, runs := c.do("GET", base+"/runs", "")
			if len(runs) != 2 {
				t.Fatalf("runs: %v", runs)
			}
			skip := runs[0].(map[string]any)["stepSkip"].(map[string]any)
			if skip["by"] != "me" || skip["source"] != source || skip["step"] != "验收" || skip["at"] == nil {
				t.Fatalf("record: %v", skip)
			}
			if status, res, _ := c.do("POST", base+"/actions/skip", ""); status != 409 || !strings.Contains(res["error"].(map[string]any)["message"].(string), "合并") {
				t.Fatalf("repeat: %d %v", status, res)
			}
		})
	}
}
