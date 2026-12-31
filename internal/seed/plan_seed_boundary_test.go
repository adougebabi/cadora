package seed_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/brand"
	"cadora/internal/model"
	"cadora/internal/seed"
	"cadora/internal/store"
)

// boundaryPlan is the seeded plan task with several rounds; its latest version waits for an answer.
const boundaryPlan = "T-91061"

// seededServer is the demo scenario behind the real API, on a database file that can be reopened.
type seededServer struct {
	t       *testing.T
	dir     string
	st      *store.Store
	handler http.Handler
	session *store.Session
}

func newSeededServer(t *testing.T) *seededServer {
	t.Helper()
	s := &seededServer{t: t, dir: t.TempDir()}
	t.Cleanup(func() {
		if s.st != nil {
			s.st.Close()
		}
	})
	s.open()
	s.load()
	if err := s.st.SetPassword("verify", "verify-password-123"); err != nil {
		t.Fatal(err)
	}
	s.login()
	return s
}

func (s *seededServer) open() {
	s.t.Helper()
	st, err := store.Open(filepath.Join(s.dir, "demo.db"))
	if err != nil {
		s.t.Fatalf("open the database: %v", err)
	}
	s.st = st
	s.handler = (&api.Server{Store: st, DataDir: s.dir}).Handler(nil)
}

func (s *seededServer) load() {
	s.t.Helper()
	if err := seed.Demo(s.st, s.dir); err != nil {
		s.t.Fatalf("load the demo seed: %v", err)
	}
}

func (s *seededServer) login() {
	s.t.Helper()
	session, err := s.st.Login("verify", "verify-password-123")
	if err != nil {
		s.t.Fatal(err)
	}
	s.session = session
}

// restart closes the database and serves it again, as a new server process does.
func (s *seededServer) restart() {
	s.t.Helper()
	if err := s.st.Close(); err != nil {
		s.t.Fatal(err)
	}
	s.st = nil
	s.open()
	s.login()
}

func (s *seededServer) do(method, path, body string) (int, []byte) {
	s.t.Helper()
	req := httptest.NewRequest(method, "/api/v1/tasks/"+boundaryPlan+path+"?project=cadora", strings.NewReader(body))
	req.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: s.session.Secret})
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-CSRF-Token", s.session.CSRF)
	rec := httptest.NewRecorder()
	s.handler.ServeHTTP(rec, req)
	return rec.Code, rec.Body.Bytes()
}

// detail reads the task back through the API and checks that every round is complete.
func (s *seededServer) detail() model.Task {
	s.t.Helper()
	code, body := s.do(http.MethodGet, "", "")
	if code != http.StatusOK {
		s.t.Fatalf("read %s: HTTP %d %s", boundaryPlan, code, body)
	}
	var task model.Task
	if err := json.Unmarshal(body, &task); err != nil {
		s.t.Fatal(err)
	}
	if task.Plan == nil {
		s.t.Fatalf("%s has no plan: %s", boundaryPlan, body)
	}
	checkRounds(s.t, rounds(task))
	return task
}

func rounds(task model.Task) []model.PlanVersion {
	latest := *task.Plan
	latest.History, latest.Answers, latest.Approval = nil, nil, nil
	return append(append([]model.PlanVersion{}, task.Plan.History...), latest)
}

// checkRounds wants at least two versions, each with a body, and each after the first with a note on
// how it handled an answer to the version right before it (the first has no version before it).
func checkRounds(t *testing.T, got []model.PlanVersion) {
	t.Helper()
	if len(got) < 2 {
		t.Fatalf("%s has %d rounds, want at least 2", boundaryPlan, len(got))
	}
	for i, v := range got {
		if v.Version != i+1 {
			t.Errorf("round %d has version %d, want %d", i+1, v.Version, i+1)
		}
		if strings.TrimSpace(v.Plan.Summary) == "" || strings.TrimSpace(v.Plan.Approach) == "" {
			t.Errorf("round %d has an empty body: summary %q, approach %q", i+1, v.Plan.Summary, v.Plan.Approach)
		}
		if i == 0 {
			continue
		}
		noted := false
		for _, o := range v.Plan.AnswerOutcomes {
			if strings.TrimSpace(o.Applied) == "" && strings.TrimSpace(o.Reason) == "" {
				t.Errorf("round %d has an empty note for answer %d", i+1, o.AnswerID)
				continue
			}
			for _, ref := range o.AnsweredQuestions {
				noted = noted || strings.HasPrefix(ref, fmt.Sprintf("v%d:", i))
			}
		}
		if !noted {
			t.Errorf("round %d has no note on v%d: %+v", i+1, i, v.Plan.AnswerOutcomes)
		}
	}
}

func asJSON(t *testing.T, v any) string {
	t.Helper()
	raw, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(raw)
}

func wantSame(t *testing.T, when string, before, after any) {
	t.Helper()
	if b, a := asJSON(t, before), asJSON(t, after); a != b {
		t.Fatalf("%s: changed\nbefore %s\nafter  %s", when, b, a)
	}
}

// cadora: T-939 C1
func TestSeededPlanRoundsAreComplete(t *testing.T) {
	s := newSeededServer(t)
	s.detail()
	// They are still complete when the seed is loaded over itself.
	s.load()
	s.detail()
}

// cadora: T-939 C2
func TestSeedLoadedAgainKeepsPlanRounds(t *testing.T) {
	s := newSeededServer(t)
	first := s.detail()
	tasks, err := s.st.Tasks("")
	if err != nil {
		t.Fatal(err)
	}
	check := func(when string) {
		t.Helper()
		wantSame(t, when, first, s.detail())
		again, err := s.st.Tasks("")
		if err != nil {
			t.Fatal(err)
		}
		if len(again) != len(tasks) {
			t.Fatalf("%s: %d tasks, want %d", when, len(again), len(tasks))
		}
	}
	s.load()
	check("second load")
	s.restart()
	s.load()
	check("load after a restart")
}

// A database with other projects is not the demo: loading must refuse and add nothing.
func TestSeedRefusesOtherProjects(t *testing.T) {
	dir := t.TempDir()
	st, err := store.Open(filepath.Join(dir, "own.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if _, err := st.CreateProject("own", "Own", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	if err := seed.Demo(st, dir); err == nil {
		t.Fatal("the demo was loaded over another project")
	}
	projects, err := st.Projects()
	if err != nil {
		t.Fatal(err)
	}
	if len(projects) != 1 || projects[0].ID != "own" {
		t.Fatalf("projects = %+v, want only own", projects)
	}
}

// cadora: T-939 C3
func TestBlankPlanAnswerAddsNoRound(t *testing.T) {
	s := newSeededServer(t)
	before := s.detail()
	for _, body := range []string{
		``,
		`{}`,
		`{"planVersion":3,"text":"","answers":[]}`,
		`{"planVersion":3,"text":" \n\t","answers":[{"question":1,"text":"  "}]}`,
		`{"planVersion":3,"refine":true,"answers":[{"question":1,"text":""}]}`,
	} {
		if code, got := s.do(http.MethodPost, "/feedback", body); code != http.StatusBadRequest {
			t.Errorf("blank answer %q: HTTP %d %s, want 400", body, code, got)
		}
		wantSame(t, fmt.Sprintf("after blank answer %q", body), before, s.detail())
	}
	s.load()
	wantSame(t, "after loading the seed again", before, s.detail())
}

// cadora: T-939 C4
func TestRepeatedPlanAnswerAddsNoRound(t *testing.T) {
	s := newSeededServer(t)
	before := s.detail()
	const answer = "不限制"
	submit := func(when string) {
		t.Helper()
		body := fmt.Sprintf(`{"planVersion":3,"refine":true,"answers":[{"question":1,"text":%q}]}`, answer)
		if code, got := s.do(http.MethodPost, "/feedback", body); code != http.StatusOK {
			t.Fatalf("%s: HTTP %d %s, want 200", when, code, got)
		}
	}
	check := func(when string) {
		t.Helper()
		task := s.detail()
		wantSame(t, when+": rounds", rounds(before), rounds(task))
		if n := len(task.Plan.Answers); n != len(before.Plan.Answers)+1 || task.Plan.Answers[n-1].Text != answer {
			t.Fatalf("%s: answers %+v, want the seeded %d and %q once", when, task.Plan.Answers, len(before.Plan.Answers), answer)
		}
		runs, err := s.st.Runs(boundaryPlan)
		if err != nil {
			t.Fatal(err)
		}
		queued := 0
		for _, r := range runs {
			if r.State == "queued" {
				queued++
			}
		}
		if queued != 1 {
			t.Fatalf("%s: %d rewrites queued, want 1", when, queued)
		}
	}
	submit("first submission")
	check("first submission")
	submit("repeat")
	check("repeat")
	// Loading the seed again neither drops the answer nor makes the repeat look new.
	s.restart()
	s.load()
	submit("repeat after a restart and reload")
	check("repeat after a restart and reload")
}

// C5: malformed answers get a 4xx with a code and a message, change nothing, and the seed still loads.
func TestInvalidPlanAnswerIsRefused(t *testing.T) {
	s := newSeededServer(t)
	before := s.detail()
	for _, tc := range []struct {
		name, body string
		status     int
		code       string
	}{
		{"answer over 4000 characters", `{"planVersion":3,"answers":[{"question":1,"text":"` + strings.Repeat("长", 4001) + `"}]}`, 400, "INVALID"},
		{"body over 64 KB", `{"planVersion":3,"text":"` + strings.Repeat("长", 30000) + `"}`, 413, "TOO_LARGE"},
		{"no plan version", `{"answers":[{"question":1,"text":"不限制"}]}`, 400, "INVALID"},
		{"no question number", `{"planVersion":3,"answers":[{"text":"不限制"}]}`, 400, "INVALID"},
		{"no answer text", `{"planVersion":3,"answers":[{"question":1}]}`, 400, "EMPTY_ANSWER"},
		{"unknown field", `{"planVersion":3,"answers":[{"question":1,"text":"不限制","extra":true}]}`, 400, "INVALID_JSON"},
		{"unknown question", `{"planVersion":3,"answers":[{"question":99,"text":"不限制"}]}`, 400, "INVALID"},
		{"wrong type", `{"planVersion":"3","answers":[{"question":1,"text":"不限制"}]}`, 400, "INVALID_JSON"},
		{"older version", `{"planVersion":1,"answers":[{"question":1,"text":"不限制"}]}`, 409, "CONFLICT"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			status, raw := s.do(http.MethodPost, "/feedback", tc.body)
			var got struct {
				Error struct{ Code, Message string }
			}
			if err := json.Unmarshal(raw, &got); err != nil {
				t.Fatalf("HTTP %d with an unreadable body %q: %v", status, raw, err)
			}
			if status != tc.status || got.Error.Code != tc.code || got.Error.Message == "" {
				t.Fatalf("HTTP %d %s, want %d %s with a message", status, raw, tc.status, tc.code)
			}
			wantSame(t, tc.name, before, s.detail())
		})
	}
	s.load()
	wantSame(t, "after loading the seed again", before, s.detail())
}

// C6: rounds and answers, seeded and submitted, read back the same after a restart.
func TestPlanRoundsReadBackAfterRestart(t *testing.T) {
	s := newSeededServer(t)
	if code, got := s.do(http.MethodPut, "/plan-answers", `{"planVersion":3,"answers":[{"question":1,"text":"不限制"}]}`); code != http.StatusOK {
		t.Fatalf("save an answer: HTTP %d %s", code, got)
	}
	before := s.detail()
	if len(before.Plan.Answers) != 3 {
		t.Fatalf("answers = %+v, want the 2 seeded and the saved one", before.Plan.Answers)
	}
	for _, a := range before.Plan.Answers {
		if strings.TrimSpace(a.Text) == "" || a.QuestionText == "" {
			t.Errorf("answer %d is incomplete: %+v", a.ID, a)
		}
	}
	s.restart()
	wantSame(t, "after a restart", before, s.detail())
}
