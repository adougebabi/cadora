package store

// cadora: T-545 C3
// cadora: T-545 C4

import (
	"encoding/json"
	"strings"
	"testing"

	"cadora/internal/model"
)

// The investigation card's "现象复现" row and its evidence chips (source task IDs) come from report.json,
// so they must survive reading the report and cleaning it; a task ID the card cannot link to is dropped.
func TestInvestigationCardFields(t *testing.T) {
	raw := `{"conclusion":"两个项目只剩了一组筛选条件，切换项目时自动清空旧标签。",
		"reproduction":"  切换项目时可稳定复现旧标签残留  ",
		"evidence_level":"code",
		"evidence":[{"task_id":"T-244","note":"读完规"},{"task_id":" T-245 ","note":"待代码确"},{"task_id":"看代码","note":"不是任务"}]}`
	var rep model.Investigation
	if err := json.Unmarshal([]byte(raw), &rep); err != nil {
		t.Fatal(err)
	}
	clean(&rep)
	if rep.Reproduction != "切换项目时可稳定复现旧标签残留" {
		t.Fatalf("reproduction = %q", rep.Reproduction)
	}
	got := []string{}
	for _, e := range rep.Evidence {
		got = append(got, e.TaskID)
	}
	if strings.Join(got, ",") != "T-244,T-245," {
		t.Fatalf("evidence task IDs = %q", got)
	}
	card, _ := json.Marshal(rep)
	for _, want := range []string{`"reproduction":"切换项目时可稳定复现旧标签残留"`, `"task_id":"T-244"`, `"task_id":"T-245"`} {
		if !strings.Contains(string(card), want) {
			t.Fatalf("card misses %s: %s", want, card)
		}
	}
	// A file-only evidence keeps its card shape: no empty task_id for the card to turn into a dead chip.
	only, _ := json.Marshal(model.InvestigationEvidence{File: "evidence/a.txt", Note: "慢请求统计"})
	if strings.Contains(string(only), "task_id") {
		t.Fatalf("file evidence carries a task_id: %s", only)
	}
}
