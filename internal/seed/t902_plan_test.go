package seed_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/model"
	"cadora/internal/seed"
	"cadora/internal/store"
)

// cadora: T-902 C1
func TestDemoPlanDetailCanBeAnswered(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(filepath.Join(dir, "demo.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	if err := st.SetPassword("verify", "verify-password-123"); err != nil {
		t.Fatal(err)
	}
	if err := seed.Demo(st, dir); err != nil {
		t.Fatal(err)
	}

	handler := (&api.Server{Store: st, DataDir: dir}).Handler(nil)
	login := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/login", strings.NewReader(`{"user":"verify","password":"verify-password-123"}`))
	req.Header.Set("Content-Type", "application/json")
	handler.ServeHTTP(login, req)
	cookies := login.Result().Cookies()
	if login.Code != http.StatusOK || len(cookies) == 0 {
		t.Fatalf("login: HTTP %d %s", login.Code, login.Body)
	}
	var session store.Session
	if err := json.Unmarshal(login.Body.Bytes(), &session); err != nil {
		t.Fatal(err)
	}

	const taskPath = "/api/v1/tasks/T-91060"
	readTask := func(method, path, body string) model.Task {
		t.Helper()
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(method, path+"?project=cadora", strings.NewReader(body))
		req.AddCookie(cookies[0])
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-CSRF-Token", session.CSRF)
		handler.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK {
			t.Fatalf("%s %s: HTTP %d %s", method, path, rec.Code, rec.Body)
		}
		var task model.Task
		if err := json.Unmarshal(rec.Body.Bytes(), &task); err != nil {
			t.Fatal(err)
		}
		return task
	}

	task := readTask(http.MethodGet, taskPath, "")
	if task.Kind != "plan" || task.State != "awaiting_approval" {
		t.Fatalf("task kind/state = %s/%s, want plan/awaiting_approval", task.Kind, task.State)
	}
	if task.Plan == nil {
		t.Fatal("seeded task detail is missing plan")
	}
	p := task.Plan
	if p.Version != 1 || strings.TrimSpace(p.Plan.Summary) == "" || strings.TrimSpace(p.Plan.Approach) == "" {
		t.Fatalf("seeded task detail lacks a displayable plan round: %+v", p)
	}
	if p.Approval == nil || p.Approval.OpenQuestions < 1 ||
		len(p.Plan.Questions) == 0 || strings.TrimSpace(p.Plan.Questions[0].Question) == "" {
		t.Fatalf("seeded plan has no question to answer: %+v", p)
	}
	const answer = "要，每页 50 条"
	queued := readTask(http.MethodPost, taskPath+"/feedback",
		fmt.Sprintf(`{"planVersion":%d,"refine":true,"answers":[{"question":1,"text":%q}]}`, p.Version, answer))
	if queued.State != "ready" || queued.Plan == nil || len(queued.Plan.Answers) != 1 || queued.Plan.Answers[0].Text != answer {
		t.Fatalf("expected a queued revision with the submitted answer, got state %q and plan %+v", queued.State, queued.Plan)
	}

	const historyPath = "/api/v1/tasks/T-91061"
	multi := readTask(http.MethodGet, historyPath, "").Plan
	if multi == nil || len(multi.History) < 1 {
		t.Fatalf("expected multiple persisted plan rounds, got %+v", multi)
	}
	rounds := slices.Concat(multi.History, []model.PlanVersion{*multi})
	for i, round := range rounds {
		if round.Version != i+1 || strings.TrimSpace(round.Plan.Approach) == "" {
			t.Fatalf("round %d has a missing body or incorrect version: %+v", i+1, round)
		}
		if i == 0 {
			continue
		}
		previous := rounds[i-1]
		hasNote := false
		for _, outcome := range round.Plan.AnswerOutcomes {
			for _, reply := range multi.Answers {
				if reply.ID == outcome.AnswerID && reply.Version == previous.Version && strings.TrimSpace(reply.Text) != "" &&
					(strings.TrimSpace(outcome.Applied) != "" || strings.TrimSpace(outcome.Reason) != "") {
					hasNote = true
				}
			}
		}
		if !hasNote {
			t.Fatalf("v%d lacks a note tied to an answer to v%d", round.Version, previous.Version)
		}
	}

	if err := seed.Demo(st, dir); err != nil {
		t.Fatalf("load demo again: %v", err)
	}
	if after := readTask(http.MethodGet, historyPath, "").Plan; !reflect.DeepEqual(multi, after) {
		t.Fatal("reloading demo changed the seeded plan rounds")
	}
	if after := readTask(http.MethodGet, taskPath, ""); after.State != queued.State || !reflect.DeepEqual(after.Plan, queued.Plan) {
		t.Fatal("reloading demo changed the submitted answer or queued revision")
	}
}
