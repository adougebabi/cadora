package space

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestPlanQuestionsInvalidOutput(t *testing.T) {
	out := t.TempDir()
	raw := `{"summary":"加一张表","approach":"新表加索引","tasks":[{"title":"建表","criteria":["迁移完成后有表"]}],"questions":{"question":"索引怎么建"}}`
	if err := os.WriteFile(filepath.Join(out, "plan.json"), []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	var lines []string
	plan, err := readPlan(out, func(line string) { lines = append(lines, line) })
	if err != nil || plan.Summary != "加一张表" || len(plan.Tasks) != 1 || plan.Questions == nil || len(plan.Questions) != 0 {
		t.Fatalf("plan = %+v, %v", plan, err)
	}
	if len(lines) != 1 || !strings.Contains(lines[0], "忽略不合法的方案 questions") {
		t.Fatalf("plan log = %q", lines)
	}
}
