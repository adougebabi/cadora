package cadoraissue

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"time"

	"cadora/internal/ghissue"
	"cadora/internal/model"
	"cadora/internal/store"
)

const TargetRepo = store.CadoraRepo

type Service struct {
	Store   *store.Store
	Version string
	BaseURL string
	// Auth is the GitHub authorization. When set, the saved personal access token is never read; nil keeps
	// using that token until the feature is removed.
	Auth     *Auth
	Review   func(context.Context, string, string, string) ([]Finding, error)
	mu       sync.Mutex
	lastSync map[string]time.Time
}

type Input struct {
	Report
	TaskID  string            `json:"task_id"`
	Source  string            `json:"source"`
	Fields  map[string]string `json:"fields"`
	SameAs  []string          `json:"same_as"`
	NotSame []string          `json:"not_same"`
	// NoNew: only link to or retry an existing record; result "limited" when a new one would be needed.
	NoNew bool `json:"-"`
}
type Result struct {
	Result   string             `json:"result"`
	Issue    *model.CadoraIssue `json:"issue,omitempty"`
	Findings []Finding          `json:"findings,omitempty"`
	// New: this call made a new record (sent or not), rather than linking to or retrying one.
	New bool `json:"-"`
}

func (s *Service) Submit(ctx context.Context, projectID string, in Input) (*Result, error) {
	if s.Store == nil {
		return nil, errors.New("cadora issue store is nil")
	}
	p, err := s.Store.Project(projectID)
	if err != nil {
		return nil, err
	}
	if store.IsCadoraProject(p, TargetRepo) {
		return nil, &store.Error{Status: 409, Code: "CADORA_PROJECT", Message: "这就是 cadora 项目，直接建任务"}
	}
	if err := Validate(in.Report); err != nil {
		return nil, err
	}
	terms, err := s.Store.CadoraIssueTerms(projectID)
	if err != nil {
		return nil, &store.Error{Status: 422, Code: "LINT_UNAVAILABLE", Message: "无法读取禁用词，未提交"}
	}
	findings := Lint(in.Report, terms)
	if len(findings) > 0 {
		return &Result{Result: "rejected", Findings: findings}, nil
	}
	rendered, err := Render(in.Report, Env{Version: s.Version})
	if err != nil {
		return nil, err
	}
	if s.Review == nil {
		return s.reviewUnavailable(ctx, projectID, in, rendered)
	}
	rctx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	findings, err = s.Review(rctx, projectID, rendered.Title, rendered.Body)
	if err != nil {
		return s.reviewUnavailable(ctx, projectID, in, rendered)
	}
	if len(findings) > 0 {
		return &Result{Result: "rejected", Findings: findings}, nil
	}
	return s.beginAndSend(ctx, projectID, in, rendered, true)
}

func (s *Service) reviewUnavailable(ctx context.Context, projectID string, in Input, rendered Rendered) (*Result, error) {
	fields, _ := json.Marshal(in.Fields)
	result, issue, similar, err := s.Store.BeginCadoraIssue(projectID, store.CadoraIssueInput{Kind: string(in.Kind), Area: string(in.Area), Title: rendered.Title, Body: rendered.Body, Fields: string(fields), TaskID: in.TaskID, Source: in.Source, Repo: TargetRepo, Reviewed: false, SameAs: in.SameAs, NotSame: in.NotSame, NoNew: in.NoNew})
	if err != nil {
		return nil, err
	}
	if result == "similar" {
		return &Result{Result: result, Issue: nil, Findings: similarFindings(similar)}, nil
	}
	if result == "limited" {
		return &Result{Result: result}, nil
	}
	if result == "linked" || result == "pending" {
		return &Result{Result: result, Issue: issue}, nil
	}
	issue, _ = s.Store.FailCadoraIssue(projectID, issue.ID, "REVIEW_UNAVAILABLE", "模型复核不可用，内容已保存，稍后可重试", "")
	return &Result{Result: "failed", Issue: issue, New: result == "created"}, nil
}

func (s *Service) beginAndSend(ctx context.Context, projectID string, in Input, rendered Rendered, reviewed bool) (out *Result, err error) {
	fields, _ := json.Marshal(in.Fields)
	result, issue, similar, err := s.Store.BeginCadoraIssue(projectID, store.CadoraIssueInput{Kind: string(in.Kind), Area: string(in.Area), Title: rendered.Title, Body: rendered.Body, Fields: string(fields), TaskID: in.TaskID, Source: in.Source, Repo: TargetRepo, Reviewed: reviewed, SameAs: in.SameAs, NotSame: in.NotSame, NoNew: in.NoNew})
	if err != nil {
		return nil, err
	}
	if result == "similar" {
		return &Result{Result: result, Issue: nil, Findings: similarFindings(similar)}, nil
	}
	if result == "limited" {
		return &Result{Result: result}, nil
	}
	if result == "linked" || result == "pending" {
		return &Result{Result: result, Issue: issue}, nil
	}
	defer func() {
		if out != nil {
			out.New = result == "created"
		}
	}()
	gh, err := s.github(ctx)
	if err != nil {
		return s.failGitHub(projectID, issue, err)
	}
	body := WithID(rendered.Body, issue.ID)
	gctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 45*time.Second)
	defer cancel()
	var gi *ghissue.Issue
	if issue.Attempts > 0 {
		gi, err = gh.findMarker(gctx, issue)
		if err != nil {
			return s.failGitHub(projectID, issue, err)
		}
		if gi != nil {
			issue, _ = s.Store.FinishCadoraIssue(projectID, issue.ID, gi.Number, gi.URL, gi.State)
			return &Result{Result: "linked", Issue: issue}, nil
		}
	}
	gi, err = gh.create(gctx, rendered.Title, body, rendered.Labels)
	if err != nil {
		return s.failGitHub(projectID, issue, err)
	}
	issue, err = s.Store.FinishCadoraIssue(projectID, issue.ID, gi.Number, gi.URL, gi.State)
	if err != nil {
		return nil, err
	}
	return &Result{Result: "created", Issue: issue}, nil
}

// findMarker looks for the GitHub issue of a record that may have been sent before; nil when there is none.
func (g *github) findMarker(ctx context.Context, issue *model.CadoraIssue) (gi *ghissue.Issue, err error) {
	err = g.call(ctx, func(c *ghissue.Client) (e error) {
		gi, e = c.FindMarker(ctx, TargetRepo, "cadora-issue:"+issue.ID, markerSince(issue))
		return e
	})
	return gi, err
}

func (g *github) create(ctx context.Context, title, body string, labels []string) (gi *ghissue.Issue, err error) {
	err = g.call(ctx, func(c *ghissue.Client) (e error) {
		gi, e = c.Create(ctx, TargetRepo, title, body, labels)
		return e
	})
	return gi, err
}

func (g *github) get(ctx context.Context, number int) (gi *ghissue.Issue, err error) {
	err = g.call(ctx, func(c *ghissue.Client) (e error) {
		gi, e = c.Get(ctx, TargetRepo, number)
		return e
	})
	return gi, err
}

// markerSince bounds the search for a record's marker: its issue cannot be older than the record. The day
// of slack covers clock differences.
func markerSince(issue *model.CadoraIssue) time.Time {
	return time.UnixMilli(issue.Created).Add(-24 * time.Hour)
}
func similarFindings(xs []model.CadoraIssue) []Finding {
	out := make([]Finding, 0, len(xs))
	for _, x := range xs {
		out = append(out, Finding{Field: "相似问题", Kind: "similar", Text: x.ID + " " + x.Title, Hint: "请确认是否为同一问题"})
	}
	return out
}

// failGitHub records why a record was not submitted. Without a usable credential the result is "manual":
// the person submits the issue by hand.
func (s *Service) failGitHub(projectID string, issue *model.CadoraIssue, err error) (*Result, error) {
	code, msg, raw := "UNREACHABLE", err.Error(), ""
	var ge *ghissue.Error
	if errors.As(err, &ge) {
		code, msg, raw = ge.Code, ge.Message, ge.Raw
	}
	issue, ferr := s.Store.FailCadoraIssue(projectID, issue.ID, code, msg, raw)
	if ferr != nil {
		return nil, ferr
	}
	if needsManual(err) {
		return &Result{Result: "manual", Issue: issue}, nil
	}
	return &Result{Result: "failed", Issue: issue}, nil
}

func (s *Service) Retry(ctx context.Context, projectID, id string) (*Result, error) {
	issue, err := s.Store.GetCadoraIssue(projectID, id)
	if err != nil {
		return nil, err
	}
	if issue.State == "submitted" {
		return &Result{Result: "submitted", Issue: issue}, nil
	}
	in := Input{Report: Report{Kind: Kind(issue.Kind), Area: Area(issue.Area), Title: issue.Title}, TaskID: issue.TaskID, Source: issue.Source}
	var fields map[string]string
	_ = json.Unmarshal([]byte(issue.Fields), &fields)
	in.Fields = fields
	// Stored body is canonical. Re-linting the reconstructed fields is conservative and prevents unsafe retries.
	terms, err := s.Store.CadoraIssueTerms(projectID)
	if err != nil {
		return nil, err
	}
	if f := Lint(in.Report, terms); len(f) > 0 {
		return &Result{Result: "rejected", Findings: f}, nil
	}
	if !issue.Reviewed {
		if s.Review == nil {
			issue, _ = s.Store.FailCadoraIssue(projectID, id, "REVIEW_UNAVAILABLE", "模型复核不可用，稍后可重试", "")
			return &Result{Result: "failed", Issue: issue}, nil
		}
		rc, cancel := context.WithTimeout(ctx, 60*time.Second)
		f, e := s.Review(rc, projectID, issue.Title, issue.Body)
		cancel()
		if e != nil {
			issue, _ = s.Store.FailCadoraIssue(projectID, id, "REVIEW_UNAVAILABLE", "模型复核不可用，稍后可重试", "")
			return &Result{Result: "failed", Issue: issue}, nil
		}
		if len(f) > 0 {
			return &Result{Result: "rejected", Findings: f}, nil
		}
		issue, _ = s.Store.MarkReviewed(projectID, id)
	}
	issue, err = s.Store.RetryCadoraIssue(projectID, id)
	if err != nil {
		return nil, err
	}
	rendered := Rendered{Title: issue.Title, Body: issue.Body, Labels: []string{"bug"}}
	if issue.Kind == string(KindImprovement) {
		rendered.Labels = []string{"enhancement"}
	}
	return s.sendExisting(ctx, projectID, issue, rendered)
}
func (s *Service) sendExisting(ctx context.Context, pid string, issue *model.CadoraIssue, r Rendered) (*Result, error) {
	gh, e := s.github(ctx)
	if e != nil {
		return s.failGitHub(pid, issue, e)
	}
	gctx, c := context.WithTimeout(context.WithoutCancel(ctx), 45*time.Second)
	defer c()
	gi, e := gh.findMarker(gctx, issue)
	if e != nil {
		return s.failGitHub(pid, issue, e)
	}
	if gi == nil {
		gi, e = gh.create(gctx, r.Title, WithID(r.Body, issue.ID), r.Labels)
	}
	if e != nil {
		return s.failGitHub(pid, issue, e)
	}
	issue, e = s.Store.FinishCadoraIssue(pid, issue.ID, gi.Number, gi.URL, gi.State)
	if e != nil {
		return nil, e
	}
	return &Result{Result: "created", Issue: issue}, nil
}

func (s *Service) Sync(ctx context.Context, projectID string) ([]model.CadoraIssue, error) {
	s.mu.Lock()
	if s.lastSync == nil {
		s.lastSync = map[string]time.Time{}
	}
	if t := s.lastSync[projectID]; time.Since(t) < time.Minute {
		s.mu.Unlock()
		return s.Store.ListCadoraIssues(projectID)
	}
	s.lastSync[projectID] = time.Now()
	s.mu.Unlock()
	items, e := s.Store.ListCadoraIssues(projectID)
	if e != nil {
		return nil, e
	}
	gh, ghErr := s.github(ctx)
	if needsManual(ghErr) {
		return items, nil
	}
	if ghErr != nil && errorCode(ghErr) == "" {
		return nil, ghErr
	}
	gctx, c := context.WithTimeout(context.WithoutCancel(ctx), 15*time.Second)
	defer c()
	sem := make(chan struct{}, 4)
	var wg sync.WaitGroup
	for i := range items {
		if items[i].IssueNumber == 0 || items[i].IssueState == "closed" {
			continue
		}
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			var gi *ghissue.Issue
			e := ghErr
			if e == nil {
				gi, e = gh.get(gctx, items[i].IssueNumber)
			}
			if e != nil {
				items[i].SyncError = e.Error()
				_, _ = s.Store.SaveSync(projectID, items[i].ID, store.CadoraIssueSync{IssueNumber: items[i].IssueNumber, IssueURL: items[i].IssueURL, IssueState: items[i].IssueState, StateReason: items[i].StateReason, SyncedAt: items[i].SyncedAt, SyncError: e.Error()})
				return
			}
			items[i].IssueState = gi.State
			items[i].IssueURL = gi.URL
			items[i].SyncError = ""
			_, _ = s.Store.SaveSync(projectID, items[i].ID, store.CadoraIssueSync{IssueNumber: gi.Number, IssueURL: gi.URL, IssueState: gi.State, StateReason: gi.StateReason})
		}(i)
	}
	wg.Wait()
	return s.Store.ListCadoraIssues(projectID)
}

var _ = fmt.Sprintf
