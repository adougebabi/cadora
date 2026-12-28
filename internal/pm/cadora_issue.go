package pm

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"

	"cadora/internal/cadoraissue"
)

type cadoraIssueArgs struct {
	Kind     cadoraissue.Kind `json:"kind"`
	Area     cadoraissue.Area `json:"area"`
	Title    string           `json:"title"`
	Scene    string           `json:"scene"`
	Symptom  string           `json:"symptom"`
	Impact   string           `json:"impact"`
	Steps    string           `json:"steps"`
	Expected string           `json:"expected"`
	Cause    string           `json:"cause"`
	Current  string           `json:"current"`
	Wanted   string           `json:"wanted"`
	Why      string           `json:"why"`
	TaskID   string           `json:"task_id"`
	SameAs   []string         `json:"same_as"`
	NotSame  []string         `json:"not_same"`
	RetryID  string           `json:"retry_id"`
}

func (t *tools) reportCadoraIssue(raw string) (string, string) {
	if t.issues == nil {
		return jsonText(map[string]any{"result": "failed", "error": "Cadora 问题服务不可用，内容已保存，可以重试"}), ""
	}
	var in cadoraIssueArgs
	if err := json.Unmarshal([]byte(raw), &in); err != nil {
		return jsonText(map[string]any{"result": "rejected", "error": "参数格式不正确"}), ""
	}
	if in.RetryID != "" {
		r, err := t.issues.Retry(context.Background(), t.projectID, in.RetryID)
		return t.issueResult(r, err)
	}
	r, err := t.issues.Submit(context.Background(), t.projectID, cadoraissue.Input{Report: cadoraissue.Report{Kind: in.Kind, Area: in.Area, Title: in.Title, Scene: in.Scene, Symptom: in.Symptom, Impact: in.Impact, Steps: in.Steps, Expected: in.Expected, Cause: in.Cause, Current: in.Current, Wanted: in.Wanted, Why: in.Why}, TaskID: in.TaskID, Source: "chat", SameAs: in.SameAs, NotSame: in.NotSame, Fields: map[string]string{"scene": in.Scene, "symptom": in.Symptom, "impact": in.Impact, "steps": in.Steps, "expected": in.Expected, "cause": in.Cause, "current": in.Current, "wanted": in.Wanted, "why": in.Why}})
	return t.issueResult(r, err)
}
func (t *tools) issueResult(r *cadoraissue.Result, err error) (string, string) {
	if err != nil {
		return jsonText(map[string]any{"result": "failed", "error": err.Error()}), ""
	}
	if r == nil {
		return jsonText(map[string]any{"result": "failed", "error": "内容已保存，可以重试"}), ""
	}
	out := map[string]any{"result": r.Result, "findings": r.Findings}
	if r.Issue != nil {
		out["issue"] = r.Issue
	}
	if r.Result == "created" || r.Result == "linked" || r.Result == "failed" {
		text := fmt.Sprintf("Cadora 问题提交%s。", map[string]string{"created": "成功", "linked": "已关联", "failed": "失败"}[r.Result])
		if r.Issue != nil && r.Issue.IssueURL != "" {
			text += "\n" + r.Issue.IssueURL
		}
		detail := ""
		if r.Issue != nil {
			detail = r.Issue.Body
			if r.Result == "failed" {
				text += "\n" + r.Issue.Error + "。内容已保存，可以重试"
			}
		}
		body := map[string]any{"text": text}
		if detail != "" {
			body["detail"] = detail
		}
		_, _ = t.st.PostMessage("pm:"+t.projectID, "pm", "text", body)
	}
	summary := ""
	if r.Issue != nil && r.Issue.IssueURL != "" {
		summary = "提交 Cadora 问题"
	}
	return jsonText(out), summary
}
func (t *tools) listCadoraIssues(raw string) (string, string) {
	var in struct {
		Refresh bool `json:"refresh"`
	}
	_ = json.Unmarshal([]byte(raw), &in)
	if t.issues == nil {
		return jsonText(map[string]any{"error": "Cadora 问题服务不可用"}), ""
	}
	var xs any
	var err error
	if in.Refresh {
		xs, err = t.issues.Sync(context.Background(), t.projectID)
	} else {
		xs, err = t.st.ListCadoraIssues(t.projectID)
	}
	if err != nil {
		return jsonText(map[string]any{"error": err.Error()}), ""
	}
	return jsonText(map[string]any{"items": xs}), ""
}

var _ = strings.TrimSpace
