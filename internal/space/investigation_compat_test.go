package space

import (
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"cadora/internal/model"
)

// Bots sometimes write evidence and journey.steps as text: the report is still read. Objects read as before,
// and a file that is not JSON, or has another wrong structure, still fails.
func TestInvestigationReportCompat(t *testing.T) {
	read := func(t *testing.T, raw string) (*model.Investigation, error) {
		t.Helper()
		dir := t.TempDir()
		if err := os.WriteFile(filepath.Join(dir, "report.json"), []byte(raw), 0o600); err != nil {
			t.Fatal(err)
		}
		inv, _, err := readReport(dir)
		return inv, err
	}
	for _, c := range []struct {
		name, raw string
		evidence  model.InvestigationEvidenceList
		steps     model.JourneyStepList
	}{
		{"text items", `{"conclusion":"空间离线","evidence":["心跳停了",{"file":"evidence/a.txt","note":"日志"},"evidence/b.png"],"journey":{"status":"pass","steps":["打开空间页",{"step":"看状态","status":"pass"}]}}`,
			model.InvestigationEvidenceList{{Note: "心跳停了"}, {File: "evidence/a.txt", Note: "日志"}, {File: "evidence/b.png"}},
			model.JourneyStepList{{Step: "打开空间页"}, {Step: "看状态", Status: "pass"}}},
		{"one text", `{"conclusion":"空间离线","evidence":"日志里 \"timeout\"","journey":{"status":"pass","steps":"打开空间页"}}`,
			model.InvestigationEvidenceList{{Note: `日志里 "timeout"`}}, model.JourneyStepList{{Step: "打开空间页"}}},
		{"empty text", `{"conclusion":"空间离线","evidence":"","journey":{"status":"blocked","steps":""}}`,
			model.InvestigationEvidenceList{}, model.JourneyStepList{}},
		{"objects", `{"conclusion":"空间离线","evidence":[{"file":"evidence/a.png","note":"截图","task_id":"T-1","artifact":"A-1","image":true}],"journey":{"status":"fail","steps":[{"step":"点连接","status":"fail","note":"没反应"}]}}`,
			model.InvestigationEvidenceList{{File: "evidence/a.png", Note: "截图", TaskID: "T-1", Artifact: "A-1", Image: true}},
			model.JourneyStepList{{Step: "点连接", Status: "fail", Note: "没反应"}}},
		{"null", `{"conclusion":"空间离线","evidence":null,"journey":{"status":"blocked","steps":null}}`, nil, nil},
	} {
		t.Run(c.name, func(t *testing.T) {
			inv, err := read(t, c.raw)
			if err != nil {
				t.Fatal(err)
			}
			if inv.Conclusion != "空间离线" || !reflect.DeepEqual(inv.Evidence, c.evidence) || !reflect.DeepEqual(inv.Journey.Steps, c.steps) {
				t.Fatalf("got %+v, journey %+v", inv, inv.Journey)
			}
		})
	}
	for name, raw := range map[string]string{
		"not JSON":        "调查完了，空间离线",
		"cut off":         `{"conclusion":"空间离线","evidence":["心跳`,
		"wrong structure": `{"conclusion":"空间离线","evidence":[1]}`,
	} {
		t.Run(name, func(t *testing.T) {
			if inv, err := read(t, raw); err == nil || inv != nil || !strings.HasPrefix(err.Error(), "report.json 不是合法的 JSON（") {
				t.Fatalf("got %+v, %v", inv, err)
			}
		})
	}
}
