package api_test

// cadora: T-982 C1
// cadora: T-982 C2
// cadora: T-982 C3
// cadora: T-982 C5
// Guard tests: the behavior already holds on the baseline. They cover what T-897 (two rounds) leaves open.

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

// edgeRound is what one round of the test plan says.
type edgeRound struct {
	approach, question, supplement string // supplement: how the reply to the round before was applied
}

// edgeVersion is one plan version as the detail response carries it.
type edgeVersion struct {
	Version int   `json:"version"`
	Created int64 `json:"created"`
	Plan    struct {
		Approach  string `json:"approach"`
		Questions []struct {
			Question string `json:"question"`
		} `json:"questions"`
		AnswerOutcomes []struct {
			AnswerID int64  `json:"answer_id"`
			Applied  string `json:"applied"`
		} `json:"answer_outcomes"`
	} `json:"plan"`
}

type edgePlan struct {
	edgeVersion
	Answers []struct {
		ID      int64  `json:"id"`
		Version int    `json:"version"`
		Text    string `json:"text"`
	} `json:"answers"`
	History []edgeVersion `json:"history"`
}

// edgePlanTask creates a plan task whose runs the test delivers itself.
func edgePlanTask(t *testing.T) (c *client, space, taskID string) {
	t.Helper()
	c = queueClient(t)
	code, err := c.store.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	space, _, err = c.store.JoinSpace(code, "planner", 1, nil, store.Detected{OS: "linux", Engines: []string{"claude"}, Features: []string{store.FeaturePlan}})
	if err != nil {
		t.Fatal(err)
	}
	if err := c.store.AssignSpace("demo", space); err != nil {
		t.Fatal(err)
	}
	if _, err := c.store.AddBoundBot("demo", "plan", "方案", space, "claude"); err != nil {
		t.Fatal(err)
	}
	task, err := c.store.CreatePlanTask("demo", store.NewPlan{Title: "方案详情边界", Brief: "需求原文"})
	if err != nil {
		t.Fatal(err)
	}
	return c, space, task.ID
}

func edgeNextRun(t *testing.T, c *client, space, taskID string) *store.RunSpec {
	t.Helper()
	run, err := c.store.NextRun(space)
	if err != nil || run == nil || run.Kind != "plan" || run.TaskID != taskID {
		t.Fatalf("next plan run: %+v, %v", run, err)
	}
	return run
}

func edgeReply(round int) string { return fmt.Sprintf("对第 %d 轮疑问的答复", round) }

// deliverEdgeRounds writes the rounds in order, answering each round's question through the API before the next one.
// As the plan bot must, every version restates how all replies so far were handled.
func deliverEdgeRounds(t *testing.T, c *client, space, taskID string, rounds []edgeRound) {
	t.Helper()
	yes := true
	var outcomes []model.PlanAnswerOutcome
	for i, r := range rounds {
		if i > 0 {
			body := fmt.Sprintf(`{"planVersion":%d,"answers":[{"question":1,"text":%q}]}`, i, edgeReply(i))
			if status, obj, _ := c.do("POST", "/api/v1/tasks/"+taskID+"/feedback", body); status != http.StatusOK {
				t.Fatalf("answer round %d: %d %v", i, status, obj)
			}
		}
		run := edgeNextRun(t, c, space, taskID)
		if i > 0 {
			match := regexp.MustCompile(`回答 (\d+)（[^\n]+）\n` + regexp.QuoteMeta(edgeReply(i))).FindStringSubmatch(run.Brief)
			if match == nil {
				t.Fatalf("round %d brief lacks the reply %q:\n%s", i+1, edgeReply(i), run.Brief)
			}
			id, err := strconv.ParseInt(match[1], 10, 64)
			if err != nil {
				t.Fatal(err)
			}
			outcomes = append(outcomes, model.PlanAnswerOutcome{AnswerID: id, AnsweredQuestions: []string{fmt.Sprintf("v%d:q1", i)}, Adopted: &yes, Applied: r.supplement})
		}
		plan := &model.TechPlan{
			Summary:  fmt.Sprintf("第 %d 轮摘要", i+1),
			Approach: r.approach,
			Tasks: []model.PlanTask{{Title: "实现", Brief: "实现说明", Size: "small", Criteria: []string{"当调用接口时，应返回 200"},
				Checks: []model.PlanCheck{{Criterion: 1, Manual: "人工核对"}}}},
			AnswerOutcomes: append([]model.PlanAnswerOutcome{}, outcomes...),
		}
		if r.question != "" {
			plan.Questions = []model.PlanQuestion{{Question: r.question, Options: []model.PlanOption{{Label: "可以"}}}}
		}
		if err := c.store.FinishRun(space, run.RunID, store.RunResult{Outcome: "succeeded", Plan: plan}); err != nil {
			t.Fatal(err)
		}
		// A refused plan is sent back for repair without an error; stop here rather than at a confusing later step.
		if task, err := c.store.Task(taskID); err != nil || task.Plan == nil || task.Plan.Version != i+1 {
			t.Fatalf("round %d was not recorded: %+v, %v", i+1, task, err)
		}
	}
}

// edgeDetail reads the detail endpoint: the top-level fields, and the plan when there is one.
func edgeDetail(t *testing.T, c *client, taskID string) (map[string]json.RawMessage, *edgePlan) {
	t.Helper()
	res, err := c.http.Get(c.base + "/api/v1/tasks/" + taskID)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK {
		t.Fatalf("detail = %d %s", res.StatusCode, raw)
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		t.Fatal(err)
	}
	var body struct {
		Plan *edgePlan `json:"plan"`
	}
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatal(err)
	}
	return fields, body.Plan
}

// checkEdgeRounds compares every round, not only the first and the last, with what was written.
func checkEdgeRounds(t *testing.T, plan *edgePlan, want []edgeRound) {
	t.Helper()
	if plan == nil {
		t.Fatal("detail has no plan")
	}
	got := append(append([]edgeVersion{}, plan.History...), plan.edgeVersion)
	if len(got) != len(want) {
		t.Fatalf("got %d rounds, want %d", len(got), len(want))
	}
	if len(plan.Answers) != len(want)-1 {
		t.Fatalf("got %d answers, want %d: %+v", len(plan.Answers), len(want)-1, plan.Answers)
	}
	for i, a := range plan.Answers {
		if a.Version != i+1 || a.Text != edgeReply(i+1) {
			t.Errorf("answer %d = %+v, want v%d %q", i, a, i+1, edgeReply(i+1))
		}
	}
	for i, v := range got {
		if v.Version != i+1 || v.Created == 0 {
			t.Errorf("position %d holds version %d (created %d), want version %d", i, v.Version, v.Created, i+1)
		}
		if v.Plan.Approach != want[i].approach {
			t.Errorf("round %d approach: got %d bytes %.80q, want %d bytes %.80q", i+1, len(v.Plan.Approach), v.Plan.Approach, len(want[i].approach), want[i].approach)
		}
		if len(v.Plan.Questions) != 1 || v.Plan.Questions[0].Question != want[i].question {
			t.Errorf("round %d questions = %+v, want %q", i+1, v.Plan.Questions, want[i].question)
		}
		if len(v.Plan.AnswerOutcomes) != i {
			t.Errorf("round %d has %d supplements, want %d", i+1, len(v.Plan.AnswerOutcomes), i)
			continue
		}
		for j, o := range v.Plan.AnswerOutcomes {
			if o.AnswerID != plan.Answers[j].ID || o.Applied != want[j+1].supplement {
				t.Errorf("round %d supplement %d = %+v, want answer %d %q", i+1, j+1, o, plan.Answers[j].ID, want[j+1].supplement)
			}
		}
	}
}

func TestPlanDetailReturnsThreeOrMoreRoundsInOrder(t *testing.T) {
	for _, n := range []int{3, 5} {
		t.Run(fmt.Sprintf("%d rounds", n), func(t *testing.T) {
			var rounds []edgeRound
			for i := 1; i <= n; i++ {
				rounds = append(rounds, edgeRound{
					approach:   fmt.Sprintf("第 %d 轮正文", i),
					question:   fmt.Sprintf("第 %d 轮的疑问？", i),
					supplement: fmt.Sprintf("第 %d 轮对上一版的补充", i),
				})
			}
			c, space, id := edgePlanTask(t)
			deliverEdgeRounds(t, c, space, id, rounds)
			_, plan := edgeDetail(t, c, id)
			checkEdgeRounds(t, plan, rounds)
		})
	}
}

// Before the first version there is no plan: the detail leaves the field out (or null), never an empty version.
func TestPlanDetailWithoutAnyRound(t *testing.T) {
	c, space, id := edgePlanTask(t)
	check := func(when string) {
		t.Helper()
		fields, plan := edgeDetail(t, c, id)
		if plan != nil {
			t.Errorf("%s: plan = %s, want none", when, fields["plan"])
		}
		var kind, state string
		json.Unmarshal(fields["kind"], &kind)
		json.Unmarshal(fields["state"], &state)
		if kind != "plan" || state == "" || state == "awaiting_approval" {
			t.Errorf("%s: kind %q, state %q", when, kind, state)
		}
	}
	check("queued")
	edgeNextRun(t, c, space, id)
	check("first version being written")
}

func TestPlanDetailWithOneRound(t *testing.T) {
	for _, question := range []string{"只有一轮的疑问？", ""} {
		t.Run(fmt.Sprintf("question %q", question), func(t *testing.T) {
			c, space, id := edgePlanTask(t)
			deliverEdgeRounds(t, c, space, id, []edgeRound{{approach: "唯一一轮正文", question: question}})
			fields, plan := edgeDetail(t, c, id)
			if plan == nil {
				t.Fatal("detail has no plan")
			}
			if plan.Version != 1 || plan.Created == 0 || plan.Plan.Approach != "唯一一轮正文" {
				t.Errorf("plan = %+v", plan.edgeVersion)
			}
			if len(plan.History) != 0 || len(plan.Answers) != 0 || len(plan.Plan.AnswerOutcomes) != 0 {
				t.Errorf("history %+v, answers %+v, supplements %+v, want none", plan.History, plan.Answers, plan.Plan.AnswerOutcomes)
			}
			if question != "" {
				if len(plan.Plan.Questions) != 1 || plan.Plan.Questions[0].Question != question {
					t.Errorf("questions = %+v, want %q", plan.Plan.Questions, question)
				}
				return
			}
			// No questions is an empty list, which clients can tell from unknown.
			if plan.Plan.Questions == nil || len(plan.Plan.Questions) != 0 {
				t.Errorf("questions should be []: %s", fields["plan"])
			}
		})
	}
}

// Every round keeps its text byte for byte, as an earlier version and as the latest one.
func TestPlanDetailKeepsTextVerbatim(t *testing.T) {
	long := "\n\n  开头有空行和缩进\n" + strings.Repeat("长文本：第一句。<b>&\"引号\"</b> \\n 不是换行 🚀\n\t- 缩进列表项  \n", 2000) + "结尾标记  \n\n"
	rounds := []edgeRound{
		{approach: "  \t前后空白  \n第二行\r\n\n第四行（上一行是空行）\n  ", question: "  第一行疑问\n  第二行疑问？  \n"},
		{approach: long, question: "长文本这一轮的疑问？\n", supplement: "补充第一行\n\n  补充第三行，保留缩进"},
		{approach: "\n" + long + "末轮", question: " 末轮疑问？ ", supplement: strings.Repeat("长补充\n", 500) + "结束"},
	}
	c, space, id := edgePlanTask(t)
	deliverEdgeRounds(t, c, space, id, rounds)
	_, plan := edgeDetail(t, c, id)
	checkEdgeRounds(t, plan, rounds)
}

// edgeTestsWithoutPass re-runs this test binary for exactly the named tests, as `go test -run '^(...)$' -v` does, and
// returns those without a "--- PASS: <name>" line. The exit code alone proves nothing: it is 0 when no test matches.
func edgeTestsWithoutPass(t *testing.T, names ...string) (missing []string) {
	t.Helper()
	binary, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	out, err := exec.Command(binary, "-test.run", "^("+strings.Join(names, "|")+")$", "-test.v", "-test.count=1", "-test.timeout=2m").CombinedOutput()
	if err != nil {
		t.Fatalf("run %v: %v\n%s", names, err, out)
	}
	for _, name := range names {
		if !strings.Contains("\n"+string(out), "\n--- PASS: "+name+" (") {
			missing = append(missing, name)
		}
	}
	return missing
}

// Renaming, removing or skipping a T-982 test fails here instead of passing as "no tests to run".
func TestPlanDetailEdgeTestsReallyRun(t *testing.T) {
	if missing := edgeTestsWithoutPass(t,
		"TestPlanDetailReturnsThreeOrMoreRoundsInOrder",
		"TestPlanDetailWithoutAnyRound",
		"TestPlanDetailWithOneRound",
		"TestPlanDetailKeepsTextVerbatim",
	); len(missing) != 0 {
		t.Errorf("no PASS line for %v", missing)
	}
	// The check itself must notice a name that matches nothing, although that run exits 0.
	const absent = "TestPlanDetailNoSuchTest"
	if missing := edgeTestsWithoutPass(t, absent); len(missing) != 1 || missing[0] != absent {
		t.Errorf("a run without matching tests was taken for a pass: missing = %v", missing)
	}
}
