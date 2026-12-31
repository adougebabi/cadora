package api_test

import (
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"path/filepath"
	"reflect"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/brand"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/seed"
	"cadora/internal/store"
)

func TestPlanDetailRoundsPreservesMultilineText(t *testing.T) {
	c := setup(t)
	approach := "  首行保留前导空格  \n第二行包含内容\n  第三行保留尾随空格  \n" + strings.Repeat("长文本段落：保持每个字符原样返回。", 70)
	note := "补充说明第一行\n补充说明第二行\n补充说明第三行"
	first := &model.TechPlan{
		Summary: "逐字节回归", Approach: approach,
		Questions: []model.PlanQuestion{{Question: "确认文本？", Options: []model.PlanOption{{Label: "确认"}}}},
		Tasks:     []model.PlanTask{{Title: "文本校验", Brief: "校验正文", Size: "small", Criteria: []string{"文本原样返回"}, Checks: []model.PlanCheck{{Criterion: 1, Manual: "人工核对文本原样返回"}}}},
	}

	// The seeded project has a plan bot; locate a space with an available plan run by using its API fixture.
	// A small local space is joined and assigned so this test controls the run deterministically.
	if _, err := c.store.CreateProject("rounds-test", "Rounds test", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	invite, err := c.store.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	spaceID, _, err := c.store.JoinSpace(invite, "plan-detail-rounds", 1, []string{"linux"}, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeaturePlan}})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.store.AssignSpace("rounds-test", spaceID); err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.AddBoundBot("rounds-test", "plan", "方案测试", spaceID, "claude"); err != nil {
		t.Fatal(err)
	}
	planTask, err := c.store.CreatePlanTask("rounds-test", store.NewPlan{Title: "文本往返", Brief: "多行文本保真验证"})
	if err != nil {
		t.Fatal(err)
	}
	run, err := c.store.NextRun(spaceID)
	if err != nil || run == nil || run.TaskID != planTask.ID {
		t.Fatalf("initial plan run = %+v, %v", run, err)
	}
	if err := c.store.FinishRun(spaceID, run.RunID, store.RunResult{Outcome: "succeeded", Plan: first}); err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.RevisePlanWithAnswers(planTask.ID, 1, "", []store.PlanCardAnswer{{Question: 1, Text: "确认"}}); err != nil {
		t.Fatal(err)
	}
	run, err = c.store.NextRun(spaceID)
	if err != nil || run == nil || run.TaskID != planTask.ID {
		t.Fatalf("revision plan run = %+v, %v", run, err)
	}
	answerMatch := regexp.MustCompile(`回答 (\d+)（`).FindStringSubmatch(run.Brief)
	if answerMatch == nil {
		t.Fatalf("revision brief lacks saved answer ID: %s", run.Brief)
	}
	answerID, err := strconv.ParseInt(answerMatch[1], 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	second := &model.TechPlan{
		Summary: "逐字节回归", Approach: approach,
		Tasks:          []model.PlanTask{{Title: "文本校验", Brief: "校验正文", Size: "small", Criteria: []string{"文本原样返回"}, Checks: []model.PlanCheck{{Criterion: 1, Manual: "人工核对文本原样返回"}}}},
		AnswerOutcomes: []model.PlanAnswerOutcome{{AnswerID: answerID, AnsweredQuestions: []string{"v1:q1"}, Adopted: boolPtr(true), Applied: note}},
	}
	if err := c.store.FinishRun(spaceID, run.RunID, store.RunResult{Outcome: "succeeded", Plan: second}); err != nil {
		t.Fatal(err)
	}

	session, err := c.store.Login("me", "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	req, _ := http.NewRequest(http.MethodGet, c.base+"/api/v1/tasks/"+planTask.ID, nil)
	req.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: session.Secret})
	res, err := c.http.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		t.Fatalf("detail status = %d", res.StatusCode)
	}
	var detail struct {
		Plan struct {
			History []struct {
				Plan struct{ Approach string } `json:"plan"`
			} `json:"history"`
			Plan struct {
				Approach       string `json:"approach"`
				AnswerOutcomes []struct {
					Applied string `json:"applied"`
				} `json:"answer_outcomes"`
			} `json:"plan"`
		} `json:"plan"`
	}
	if err := json.NewDecoder(res.Body).Decode(&detail); err != nil {
		t.Fatal(err)
	}
	if len(detail.Plan.History) != 1 || detail.Plan.History[0].Plan.Approach != approach {
		t.Fatalf("earlier round approach mismatch: %+v", detail.Plan.History)
	}
	if detail.Plan.Plan.Approach != approach {
		t.Fatalf("current round approach mismatch: got %q", detail.Plan.Plan.Approach)
	}
	if len(detail.Plan.Plan.AnswerOutcomes) != 1 || detail.Plan.Plan.AnswerOutcomes[0].Applied != note {
		t.Fatalf("multiline note mismatch: %+v", detail.Plan.Plan.AnswerOutcomes)
	}
}

func boolPtr(v bool) *bool { return &v }

// cadora: T-922 C1
// cadora: T-922 C2
// cadora: T-922 C3
// cadora: T-922 C4
// cadora: T-922 C5
func TestPlanDetailEdgeCases(t *testing.T) {
	store.PasswordRounds = 1000
	dir := t.TempDir()
	dbPath := filepath.Join(dir, "cadora.db")

	startServer := func() (*store.Store, *httptest.Server, *http.Client) {
		st, err := store.Open(dbPath)
		if err != nil {
			t.Fatal(err)
		}
		hub := events.New()
		st.OnChange = hub.Publish
		srv := httptest.NewServer((&api.Server{Store: st, Events: hub, DataDir: dir}).Handler(nil))
		jar, _ := cookiejar.New(nil)
		return st, srv, &http.Client{Jar: jar}
	}

	st, srv, httpClient := startServer()
	closed := false
	t.Cleanup(func() {
		if !closed {
			srv.Close()
			st.Close()
		}
	})

	if err := seed.Demo(st, dir); err != nil {
		t.Fatal(err)
	}
	if err := st.SetPassword("me", "correct horse battery"); err != nil {
		t.Fatal(err)
	}

	if _, err := st.CreateProject("edge-test", "Edge test", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	invite, err := st.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	spaceID, _, err := st.JoinSpace(invite, "plan-detail-edge", 1, []string{"linux"}, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeaturePlan}})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.AssignSpace("edge-test", spaceID); err != nil {
		t.Fatal(err)
	}
	if _, err := st.AddBoundBot("edge-test", "plan", "方案边界", spaceID, "claude"); err != nil {
		t.Fatal(err)
	}
	planTask, err := st.CreatePlanTask("edge-test", store.NewPlan{Title: "边界测试", Brief: "方案详情边界验证"})
	if err != nil {
		t.Fatal(err)
	}

	loginSession := func(s *store.Store) string {
		ses, err := s.Login("me", "correct horse battery")
		if err != nil {
			t.Fatal(err)
		}
		return ses.Secret
	}
	fetchTask := func(base, secret, taskID string) (*http.Response, []byte) {
		req, err := http.NewRequest(http.MethodGet, base+"/api/v1/tasks/"+taskID, nil)
		if err != nil {
			t.Fatal(err)
		}
		req.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: secret})
		res, err := httpClient.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		var buf strings.Builder
		raw := make([]byte, 4096)
		for {
			n, rerr := res.Body.Read(raw)
			if n > 0 {
				buf.Write(raw[:n])
			}
			if rerr != nil {
				break
			}
		}
		return res, []byte(buf.String())
	}
	decodeTask := func(base, secret, taskID string) model.Task {
		res, body := fetchTask(base, secret, taskID)
		if res.StatusCode != http.StatusOK {
			t.Fatalf("GET /api/v1/tasks/%s status = %d, body = %s", taskID, res.StatusCode, string(body))
		}
		var task model.Task
		if err := json.Unmarshal(body, &task); err != nil {
			t.Fatalf("decode task %s: %v (body=%s)", taskID, err, string(body))
		}
		return task
	}

	secret := loginSession(st)

	// C2: 方案任务还没有任何轮次时，返回空轮次状态，不返回 500
	t.Run("C2_no_rounds", func(t *testing.T) {
		task := decodeTask(srv.URL, secret, planTask.ID)
		if task.ID != planTask.ID || task.Kind != "plan" {
			t.Fatalf("unexpected task metadata: id=%q kind=%q", task.ID, task.Kind)
		}
		if task.Plan != nil {
			t.Fatalf("expected nil plan before any round, got version=%d history=%d", task.Plan.Version, len(task.Plan.History))
		}
	})

	// 推进两轮方案，并注入空正文（approach=""）与空补充说明（applied=""、feedback=""）夹具
	run, err := st.NextRun(spaceID)
	if err != nil || run == nil || run.TaskID != planTask.ID {
		t.Fatalf("initial plan run = %+v, %v", run, err)
	}
	first := &model.TechPlan{
		Summary:   "边界回归 v1",
		Approach:  "占位待清空",
		Questions: []model.PlanQuestion{{Question: "确认边界？", Options: []model.PlanOption{{Label: "确认"}}}},
		Tasks:     []model.PlanTask{{Title: "边界任务", Brief: "校验边界", Size: "small", Criteria: []string{"边界通过"}, Checks: []model.PlanCheck{{Criterion: 1, Manual: "人工核对"}}}},
	}
	if err := st.FinishRun(spaceID, run.RunID, store.RunResult{Outcome: "succeeded", Plan: first}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.RevisePlanWithAnswers(planTask.ID, 1, "", []store.PlanCardAnswer{{Question: 1, Text: "确认"}}); err != nil {
		t.Fatal(err)
	}
	run, err = st.NextRun(spaceID)
	if err != nil || run == nil || run.TaskID != planTask.ID {
		t.Fatalf("revision plan run = %+v, %v", run, err)
	}
	answerMatch := regexp.MustCompile(`回答 (\d+)（`).FindStringSubmatch(run.Brief)
	if answerMatch == nil {
		t.Fatalf("revision brief lacks saved answer ID: %s", run.Brief)
	}
	answerID, err := strconv.ParseInt(answerMatch[1], 10, 64)
	if err != nil {
		t.Fatal(err)
	}
	second := &model.TechPlan{
		Summary:        "边界回归 v2",
		Approach:       "占位待清空",
		Tasks:          []model.PlanTask{{Title: "边界任务", Brief: "校验边界", Size: "small", Criteria: []string{"边界通过"}, Checks: []model.PlanCheck{{Criterion: 1, Manual: "人工核对"}}}},
		AnswerOutcomes: []model.PlanAnswerOutcome{{AnswerID: answerID, AnsweredQuestions: []string{"v1:q1"}, Adopted: boolPtr(false), Reason: "暂不采用"}},
	}
	if err := st.FinishRun(spaceID, run.RunID, store.RunResult{Outcome: "succeeded", Plan: second}); err != nil {
		t.Fatal(err)
	}

	// 通过测试夹具将两轮的 approach 置为空字符串，模拟空正文与空补充说明
	rawDB, err := sql.Open("sqlite", dbPath)
	if err != nil {
		t.Fatal(err)
	}
	for _, ver := range []int{1, 2} {
		var content string
		if err := rawDB.QueryRow("SELECT content FROM plans WHERE task_id=? AND version=?", planTask.ID, ver).Scan(&content); err != nil {
			t.Fatal(err)
		}
		var tp model.TechPlan
		if err := json.Unmarshal([]byte(content), &tp); err != nil {
			t.Fatal(err)
		}
		tp.Approach = ""
		updated, err := json.Marshal(tp)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := rawDB.Exec("UPDATE plans SET content=? WHERE task_id=? AND version=?", string(updated), planTask.ID, ver); err != nil {
			t.Fatal(err)
		}
	}
	rawDB.Close()

	// C1: 空正文 / 只有空补充说明：原样返回空内容，不报错、不填占位符
	t.Run("C1_empty_approach_and_empty_note", func(t *testing.T) {
		task := decodeTask(srv.URL, secret, planTask.ID)
		if task.Plan == nil {
			t.Fatal("expected non-nil plan after 2 rounds")
		}
		if len(task.Plan.History) != 1 {
			t.Fatalf("expected 1 history round, got %d", len(task.Plan.History))
		}
		if task.Plan.History[0].Plan.Approach != "" {
			t.Fatalf("expected empty history approach, got %q", task.Plan.History[0].Plan.Approach)
		}
		if task.Plan.History[0].Feedback != "" {
			t.Fatalf("expected empty history feedback, got %q", task.Plan.History[0].Feedback)
		}
		if task.Plan.Plan.Approach != "" {
			t.Fatalf("expected empty current approach, got %q", task.Plan.Plan.Approach)
		}
		if task.Plan.Feedback != "" {
			t.Fatalf("expected empty current feedback, got %q", task.Plan.Feedback)
		}
		if len(task.Plan.Plan.AnswerOutcomes) != 1 || task.Plan.Plan.AnswerOutcomes[0].Applied != "" {
			t.Fatalf("expected empty applied note, got %+v", task.Plan.Plan.AnswerOutcomes)
		}
	})

	// C3: 非法任务 ID（不存在或格式非法）：返回明确错误，不 panic
	t.Run("C3_invalid_and_missing_task_id", func(t *testing.T) {
		type errBody struct {
			Error store.Error `json:"error"`
		}
		resMissing, rawMissing := fetchTask(srv.URL, secret, "T-999999")
		if resMissing.StatusCode != http.StatusNotFound {
			t.Fatalf("missing ID status = %d, want 404 (body=%s)", resMissing.StatusCode, string(rawMissing))
		}
		var ebMissing errBody
		if err := json.Unmarshal(rawMissing, &ebMissing); err != nil || ebMissing.Error.Code != "NOT_FOUND" || ebMissing.Error.Message == "" {
			t.Fatalf("missing ID error body = %s, err=%v", string(rawMissing), err)
		}

		for _, badID := range []string{"invalid-task-id", "T-abc!@%23"} {
			resBad, rawBad := fetchTask(srv.URL, secret, badID)
			if resBad.StatusCode != http.StatusBadRequest && resBad.StatusCode != http.StatusNotFound {
				t.Fatalf("invalid ID %q status = %d, want 400 or 404 (body=%s)", badID, resBad.StatusCode, string(rawBad))
			}
			var ebBad errBody
			if err := json.Unmarshal(rawBad, &ebBad); err != nil || ebBad.Error.Code == "" || ebBad.Error.Message == "" {
				t.Fatalf("invalid ID %q error body = %s, err=%v", badID, string(rawBad), err)
			}
		}

		// 验证服务未崩溃，正常任务仍可读取
		_ = decodeTask(srv.URL, secret, planTask.ID)
	})

	// C4: 重复读取同一任务多次，每次结果逐字段一致
	var baseline model.Task
	t.Run("C4_repeated_reads_consistent", func(t *testing.T) {
		baseline = decodeTask(srv.URL, secret, planTask.ID)
		for i := 0; i < 2; i++ {
			again := decodeTask(srv.URL, secret, planTask.ID)
			if !reflect.DeepEqual(baseline, again) {
				t.Fatalf("read #%d mismatch:\ngot:  %+v\nwant: %+v", i+2, again, baseline)
			}
		}
	})

	// C5: 服务重启后再次读取同一任务，结果与重启前一致
	t.Run("C5_persisted_across_restart", func(t *testing.T) {
		srv.Close()
		if err := st.Close(); err != nil {
			t.Fatal(err)
		}
		closed = true

		st2, srv2, client2 := startServer()
		defer func() {
			srv2.Close()
			st2.Close()
		}()
		httpClient = client2
		secret2 := loginSession(st2)

		afterRestart := decodeTask(srv2.URL, secret2, planTask.ID)
		if !reflect.DeepEqual(baseline, afterRestart) {
			t.Fatalf("after restart mismatch:\ngot:  %+v\nwant: %+v", afterRestart, baseline)
		}
	})
}
