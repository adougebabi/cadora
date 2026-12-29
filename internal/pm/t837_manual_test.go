package pm

import (
	"context"
	"encoding/json"
	"strings"
	"testing"

	"cadora/internal/cadoraissue"
)

func TestReportCadoraIssueManual(t *testing.T) {
	s := t807Store(t, "acme/repo")
	svc := &cadoraissue.Service{Store: s, Review: func(context.Context, string, string, string) ([]cadoraissue.Finding, error) { return nil, nil }}
	call := t808Issue("派工失败", "任务没有开始")
	args, _ := json.Marshal(call.args)
	out, _ := toolset(s, "demo", "", svc).run(call.name, string(args))
	var got struct {
		Result, Note string
		Issue        struct{ ID, State, Error string }
	}
	if err := json.Unmarshal([]byte(out), &got); err != nil {
		t.Fatal(err)
	}
	if got.Result != "manual" || got.Issue.State != "manual" || got.Issue.Error != "" || !strings.Contains(got.Note, "还没提交") {
		t.Fatalf("result = %s", out)
	}
	if strings.Contains(out, "github.com") || strings.Contains(out, "issues/new") {
		t.Fatalf("the link must stay out of the model's context: %s", out)
	}

	ms, err := s.Messages("pm:demo")
	if err != nil || len(ms) != 1 {
		t.Fatalf("%+v %v", ms, err)
	}
	if text := ms[0].Body["text"]; text != "Cadora 问题已整理好，还没有提交到 GitHub，需要你手动提交" {
		t.Fatalf("text = %v", text)
	}
	detail, _ := ms[0].Body["detail"].(string)
	first, rest, _ := strings.Cut(detail, "\n")
	if !strings.HasPrefix(first, "[去 GitHub 手动提交](https://github.com/"+cadoraissue.TargetRepo+"/issues/new?") || !strings.HasSuffix(first, ")") {
		t.Fatalf("first line = %s", first)
	}
	if !strings.Contains(rest, "使用场景") || !strings.Contains(rest, "反馈编号："+got.Issue.ID) {
		t.Fatalf("rest = %s", rest)
	}

	list := t807Call(t, toolset(s, "demo", "", svc), "list_cadora_issues", nil)
	if item := list["items"].([]any)[0].(map[string]any); item["state"] != "manual" {
		t.Fatalf("list = %+v", item)
	}
}
