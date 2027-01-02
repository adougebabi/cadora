package cadoraissue

import (
	"bytes"
	"context"
	"fmt"
	"log"
	"net/http"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"cadora/internal/ghissue"
)

// cadora: T-1000 C3 C5
func TestT1000PollStopsAndReauthorizationCanConnect(t *testing.T) {
	s, g := t806Store(t), t839Server(t)
	a, clock := t839Auth(s, g), &t839Clock{}
	clock.install(a)
	var authorized atomic.Bool
	g.token = func(*http.Request) string {
		if authorized.Load() {
			return t839Tokens
		}
		return "<html><title>Request blocked</title>"
	}
	if _, err := a.Connect(context.Background()); err != nil {
		t.Fatal(err)
	}
	t839Until(t, "polling stopped", func() bool { return t839Status(t, a).PollStopped })
	if st := t839Status(t, a); st.State != "none" || st.Device != nil ||
		!strings.Contains(st.Error, "出网代理或网关拦截") || !strings.Contains(st.Error, "Cadora 授权会话已过期") {
		t.Fatalf("failed status: %+v", st)
	}
	if n := g.count(t839Refresh); n != 4 {
		t.Fatalf("old session made %d token requests, want 4", n)
	}
	authorized.Store(true)
	if _, err := a.Connect(context.Background()); err != nil {
		t.Fatal(err)
	}
	t839Until(t, "connected after reauthorization", func() bool {
		st := t839Status(t, a)
		return st.State == "connected" && !st.PollStopped && st.Error == "" && st.Login == "octocat" && st.CanSubmit
	})
	if n := g.count("POST /login/device/code"); n != 2 {
		t.Fatalf("issued %d device codes, want 2", n)
	}
	if n := g.count(t839Refresh); n != 5 {
		t.Fatalf("made %d token requests across both sessions, want 5", n)
	}
}

// cadora: T-1000 C3
func TestT1000PollRetryBudgetCapsLongIntervals(t *testing.T) {
	s, g := t806Store(t), t839Server(t)
	a, clock := t839Auth(s, g), &t839Clock{}
	clock.install(a)
	calls := 0
	g.token = func(*http.Request) string {
		calls++
		if calls == 1 {
			return `{"error":"slow_down","interval":50}`
		}
		return "<html><title>Request blocked</title>"
	}
	if _, err := a.Connect(context.Background()); err != nil {
		t.Fatal(err)
	}
	t839Until(t, "retry budget exhausted", func() bool { return t839Status(t, a).PollStopped })
	if n := g.count(t839Refresh); n != 2 {
		t.Fatalf("made %d token requests, want 2", n)
	}
}

// cadora: T-1000 C5
func TestT1000SuccessfulPollLogsNoCredentials(t *testing.T) {
	s, g := t806Store(t), t839Server(t)
	a := t839Auth(s, g)
	(&t839Clock{}).install(a)
	g.token = func(*http.Request) string { return t839Tokens }
	// Even a response that reflects the token into an account field must not log it.
	g.api = func(w http.ResponseWriter, _ *http.Request, token string) {
		fmt.Fprintf(w, `{"login":%q}`, token)
	}

	var out bytes.Buffer
	previous := log.Writer()
	log.SetOutput(&out)
	t.Cleanup(func() { log.SetOutput(previous) })
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	const code = "private-device-code"
	sess := &deviceSession{
		code:    &ghissue.DeviceCode{DeviceCode: code, Interval: time.Second},
		expires: a.now().Add(time.Minute),
		cancel:  cancel,
	}
	a.session = sess
	a.poll(ctx, sess)

	if st := t839Status(t, a); st.State != "connected" || !strings.Contains(out.String(), "device_flow_save_ok") {
		t.Fatal("token exchange did not result in a connected status")
	}
	for _, secret := range []string{code, "secret-access", "secret-refresh"} {
		if strings.Contains(out.String(), secret) {
			t.Fatal("the successful poll logged a credential")
		}
	}
}
