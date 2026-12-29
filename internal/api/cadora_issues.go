package api

import (
	"cadora/internal/cadoraissue"
	"cadora/internal/ghissue"
	"cadora/internal/model"
	"cadora/internal/store"
	"context"
	"net/http"
	"strings"
	"time"
)

type cadoraIssueView struct {
	ID          string `json:"id"`
	Kind        string `json:"kind"`
	Area        string `json:"area"`
	Title       string `json:"title"`
	Body        string `json:"body"`
	TaskID      string `json:"taskId,omitempty"`
	Source      string `json:"source"`
	State       string `json:"state"`
	IssueNumber int    `json:"issueNumber"`
	IssueURL    string `json:"issueUrl"`
	IssueState  string `json:"issueState"`
	StateReason string `json:"stateReason"`
	SyncedAt    int64  `json:"syncedAt"`
	SyncError   string `json:"syncError"`
	ErrorCode   string `json:"errorCode"`
	Error       string `json:"error"`
	ManualURL   string `json:"manualUrl,omitempty"`
	// ManualBody is the full text to copy, given only when the link's text is truncated.
	ManualTruncated bool   `json:"manualTruncated,omitempty"`
	ManualBody      string `json:"manualBody,omitempty"`
	ReportCount     int    `json:"reportCount"`
	Created         int64  `json:"createdAt"`
	Updated         int64  `json:"updatedAt"`
}

func (s *Server) issueView(x model.CadoraIssue) cadoraIssueView {
	if s.Store.CadoraIssueInterrupted(x) {
		x.State, x.ErrorCode, x.Error = "failed", "INTERRUPTED", "提交中断，不确定 GitHub 是否已收到；重试时会先查找，不会重复创建"
	}
	manual := cadoraissue.Manual(x)
	x = cadoraissue.Present(x)
	v := cadoraIssueView{ID: x.ID, Kind: x.Kind, Area: x.Area, Title: x.Title, Body: x.Body, TaskID: x.TaskID, Source: x.Source, State: x.State, IssueNumber: x.IssueNumber, IssueURL: x.IssueURL, IssueState: x.IssueState, StateReason: x.StateReason, SyncedAt: x.SyncedAt, SyncError: x.SyncError, ErrorCode: x.ErrorCode, Error: x.Error, ReportCount: x.ReportCount, Created: x.Created, Updated: x.Updated}
	if manual != nil {
		v.ManualURL, v.ManualTruncated = manual.URL, manual.Truncated
		if manual.Truncated {
			v.ManualBody = manual.Body
		}
	}
	return v
}
func (s *Server) cadoraIssueRoutes(a func(string, handler)) {
	a("GET /api/v1/projects/{p}/cadora-issues", s.listCadoraIssues)
	a("POST /api/v1/projects/{p}/cadora-issues/{id}/retry", s.retryCadoraIssue)
	a("POST /api/v1/projects/{p}/cadora-issues/sync", s.syncCadoraIssues)
	a("DELETE /api/v1/projects/{p}/cadora-issues/{id}", s.deleteCadoraIssue)
	a("GET /api/v1/settings/cadora-issues", s.getCadoraSettings)
	a("PUT /api/v1/settings/cadora-issues", s.putCadoraSettings)
	a("POST /api/v1/settings/cadora-issues/test", s.testCadoraSettings)
}
func (s *Server) ci() *cadoraissue.Service {
	if s.CadoraIssues != nil {
		return s.CadoraIssues
	}
	return &cadoraissue.Service{Store: s.Store, Version: s.Version}
}
func (s *Server) listCadoraIssues(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	xs, e := s.Store.ListCadoraIssues(r.PathValue("p"))
	if e != nil {
		return nil, e
	}
	out := make([]cadoraIssueView, 0, len(xs))
	for _, x := range xs {
		out = append(out, s.issueView(x))
	}
	p, e := s.Store.Project(r.PathValue("p"))
	if e != nil {
		return nil, e
	}
	return map[string]any{"repo": p.Repo, "configured": configured(s.Store), "isCadora": store.IsCadoraProject(p, cadoraissue.TargetRepo), "items": out}, nil
}
func configured(st *store.Store) bool { v, _, e := st.CadoraIssueToken(); return e == nil && v != "" }
func (s *Server) retryCadoraIssue(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	res, e := s.ci().Retry(r.Context(), r.PathValue("p"), r.PathValue("id"))
	if e != nil {
		return nil, e
	}
	if res.Result == "rejected" {
		// The page needs a record it can show: keep the content and say which section was blocked.
		reasons := make([]string, 0, len(res.Findings))
		for _, f := range res.Findings {
			reasons = append(reasons, f.Field+"："+f.Hint)
		}
		x, e := s.Store.FailCadoraIssue(r.PathValue("p"), r.PathValue("id"), "CONTENT_BLOCKED", "内容没有通过涉密检查，需要让 PM 改写后再提。"+strings.Join(reasons, "；"), "")
		if e != nil {
			return nil, e
		}
		res.Result, res.Issue = "failed", x
	}
	if res.Issue != nil {
		v := s.issueView(*res.Issue)
		return map[string]any{"result": res.Result, "issue": v}, nil
	}
	return res, nil
}
func (s *Server) syncCadoraIssues(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	xs, e := s.ci().Sync(r.Context(), r.PathValue("p"))
	if e != nil {
		return nil, e
	}
	out := make([]cadoraIssueView, 0, len(xs))
	for _, x := range xs {
		out = append(out, s.issueView(x))
	}
	p, e := s.Store.Project(r.PathValue("p"))
	if e != nil {
		return nil, e
	}
	return map[string]any{"repo": p.Repo, "configured": configured(s.Store), "isCadora": store.IsCadoraProject(p, cadoraissue.TargetRepo), "items": out}, nil
}
func (s *Server) deleteCadoraIssue(w http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	if e := s.Store.DeleteFailedCadoraIssue(r.PathValue("p"), r.PathValue("id")); e != nil {
		return nil, e
	}
	w.WriteHeader(http.StatusNoContent)
	return nil, nil
}
func (s *Server) getCadoraSettings(_ http.ResponseWriter, _ *http.Request, _ *store.Session) (any, error) {
	v, e := s.Store.CadoraIssueTokenView()
	if e != nil {
		return nil, e
	}
	return map[string]any{"repo": cadoraissue.TargetRepo, "repoUrl": "https://github.com/" + cadoraissue.TargetRepo, "hasToken": v.HasToken, "tokenMasked": v.TokenMasked, "updatedAt": v.Updated}, nil
}
func (s *Server) putCadoraSettings(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	var in struct {
		Token string `json:"token"`
		Clear bool   `json:"clearToken"`
	}
	if e := decode(r, &in, 16<<10); e != nil {
		return nil, e
	}
	v, e := s.Store.SaveCadoraIssueToken(in.Token, in.Clear)
	if e != nil {
		return nil, e
	}
	return map[string]any{"repo": cadoraissue.TargetRepo, "repoUrl": "https://github.com/" + cadoraissue.TargetRepo, "hasToken": v.HasToken, "tokenMasked": v.TokenMasked, "updatedAt": v.Updated}, nil
}
func (s *Server) testCadoraSettings(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	token, _, e := s.Store.CadoraIssueToken()
	if e != nil {
		return nil, e
	}
	if token == "" {
		return map[string]any{"ok": false, "code": "NOT_CONFIGURED", "summary": "未配置 GitHub 令牌"}, nil
	}
	ctx, c := context.WithTimeout(r.Context(), 15*time.Second)
	defer c()
	v, e := (&ghissue.Client{Token: token}).Check(ctx, cadoraissue.TargetRepo)
	if e != nil {
		if ge, ok := e.(*ghissue.Error); ok {
			return map[string]any{"ok": false, "code": ge.Code, "summary": ge.Message}, nil
		}
		return map[string]any{"ok": false, "code": "UNREACHABLE", "summary": e.Error()}, nil
	}
	summary := "令牌有效，仓库可达且已开启 issue。写权限要到首次提交才能确认。"
	if !v.HasIssues {
		summary = "仓库可达，但 issue 功能未开启。"
	}
	return map[string]any{"ok": v.HasIssues, "code": "", "summary": summary, "expiresAt": v.ExpiresAt}, nil
}
