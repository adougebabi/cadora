package space

import (
	"testing"

	"cadora/internal/flow"
)

func TestAICheckCause(t *testing.T) {
	for _, c := range []struct {
		v            *aiCriterion
		status       string
		cause        string
		failsTheTask bool
	}{
		{nil, "unverified", "", false},
		{&aiCriterion{Status: "pass", Reason: "看到了"}, "pass", "", false},
		{&aiCriterion{Status: "fail", Reason: "按钮没变色"}, "fail", "", true},
		{&aiCriterion{Status: "unverified", Reason: "mock 里没有 todo 泳道", Cause: "mock"}, "fail", flow.CauseMock, true},
		{&aiCriterion{Status: "unverified", Reason: "browser.cjs 报错", Cause: "env"}, "error", flow.CauseEnv, true},
		{&aiCriterion{Status: "pass", Reason: "看到了", Cause: "mock"}, "pass", "", false},
	} {
		r := aiCheck("C1", c.v)
		if r.Status != c.status || r.Cause != c.cause {
			t.Errorf("%+v: status=%s cause=%s, want %s %s", c.v, r.Status, r.Cause, c.status, c.cause)
		}
	}
	if g := gapChecks([]string{" ", "没测多行"}); len(g) != 1 || g[0].Status != flow.StatusGap || g[0].ID != "ai-gap-1" {
		t.Fatalf("gaps: %+v", g)
	}
}
