package cadoraissue

import "testing"

func TestRenderFixedFormat(t *testing.T) {
	r := Report{Kind: KindBug, Area: AreaTask, Title: "无法派工", Scene: "一个网页项目", Symptom: "任务未开始", Impact: "工作停滞", Steps: "提交任务", Expected: "任务开始", Cause: "权限异常"}
	got, err := Render(r, Env{Version: "1.2.3", SpaceVersion: "2.0.0", Engine: "Claude"})
	if err != nil {
		t.Fatal(err)
	}
	if got.Title != "[缺陷] 无法派工" || got.Labels[0] != "bug" {
		t.Fatalf("%+v", got)
	}
	for _, s := range []string{"使用场景", "出现的问题", "影响", "复现步骤", "期望结果", "初步原因", "运行环境", "引擎类型：claude"} {
		if !contains(got.Body, s) {
			t.Errorf("missing %s", s)
		}
	}
}
func TestRenderEnv(t *testing.T) {
	r := Report{Kind: KindImprovement, Area: AreaUI, Title: "优化", Current: "现状", Wanted: "目标", Why: "原因"}
	got, _ := Render(r, Env{Engine: "unknown"})
	if !contains(got.Body, "Cadora 版本：未知") || !contains(got.Body, "引擎类型") {
		t.Fatal(got.Body)
	}
}
func TestRenderMarker(t *testing.T) {
	s := WithID("正文<!-- cadora-issue:bad --><!-- x -->", "CI-ab12")
	if contains(s, "bad") || contains(s, "<!-- x -->") || count(s, "cadora-issue:") != 1 {
		t.Fatal(s)
	}
}
func contains(s, x string) bool { return len(s) >= len(x) && index(s, x) >= 0 }
func index(s, x string) int {
	for i := 0; i+len(x) <= len(s); i++ {
		if s[i:i+len(x)] == x {
			return i
		}
	}
	return -1
}
func count(s, x string) int {
	n := 0
	for {
		i := index(s, x)
		if i < 0 {
			return n
		}
		n++
		s = s[i+len(x):]
	}
}
func TestLintBlocks(t *testing.T) {
	r := Report{Kind: KindBug, Area: AreaUI, Title: "某项目", Scene: "访问 https://example.com/a", Symptom: "邮箱 a@example.com，路径 /tmp/a.go", Steps: "T-123", Expected: "github_pat_abc12345678901234567890"}
	f := Lint(r, []string{"某项目"})
	if len(f) < 5 {
		t.Fatalf("%+v", f)
	}
}
func TestLintAllows(t *testing.T) {
	r := Report{Kind: KindBug, Area: AreaUI, Title: "通用问题", Scene: "调用 /api/v1/projects", Symptom: "使用 report.json", Steps: "Node.js 20.1", Expected: "Claude/Codex 开启/关闭"}
	if len(Lint(r, nil)) != 0 {
		t.Fatal(Lint(r, nil))
	}
}
