package cadoraissue

import (
	"context"
	"net/http"
	"strings"
	"testing"
	"time"
)

// cadora: T-868 C1 C2 C3
func TestT868PendingShowsRepeatedPollFailures(t *testing.T) {
	s, g := t806Store(t), t839Server(t)
	a := t839Auth(s, g)
	const pending = `{"error":"authorization_pending"}`
	const invalid = `<html>bad gateway`
	steps := []struct {
		answer string
		shown  bool // whether the status carries a message after this answer
	}{
		{invalid, false},
		{pending, false}, // breaks the run of failures
		{invalid, false},
		{invalid, true},
		{invalid, true},
		{pending, false},
		{invalid, false},
		{invalid, true},
		{`{"error":"slow_down"}`, false},
		{invalid, false},
		{invalid, true},
		{t839Tokens, false},
	}
	n := 0
	g.token = func(*http.Request) string { n++; return steps[n-1].answer }
	// Each wait stops the poll loop until the test has read the status.
	waiting, next := make(chan struct{}), make(chan struct{})
	a.wait = func(ctx context.Context, _ time.Duration) error {
		waiting <- struct{}{}
		<-next
		return ctx.Err()
	}
	if _, err := a.Connect(context.Background()); err != nil {
		t.Fatal(err)
	}
	<-waiting
	for i, step := range steps[:len(steps)-1] {
		next <- struct{}{}
		<-waiting
		st := t839Status(t, a)
		if st.State != "pending" || st.Device == nil || st.Device.UserCode != "ABCD-1234" {
			t.Fatalf("step %d ended the session: %+v", i, st)
		}
		if got := strings.Contains(st.Error, "未收到有效的 GitHub 授权响应"); got != step.shown || !step.shown && st.Error != "" {
			t.Fatalf("step %d: error %q, want shown=%v", i, st.Error, step.shown)
		}
	}
	next <- struct{}{}
	t839Until(t, "connected", func() bool { return t839Status(t, a).State == "connected" })
	if st := t839Status(t, a); st.Error != "" || st.Device != nil {
		t.Fatalf("%+v", st)
	}
}
