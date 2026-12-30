package cadoraissue

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"strings"
	"testing"
	"time"

	"cadora/internal/ghissue"
)

func t881PollSession(t *testing.T, a *Auth, deviceCode string, wait func(context.Context, time.Duration) error) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	sess := &deviceSession{
		code:    &ghissue.DeviceCode{DeviceCode: deviceCode, Interval: time.Second},
		expires: time.Now().Add(time.Minute),
		cancel:  cancel,
	}
	a.wait = wait
	a.mu.Lock()
	a.session = sess
	a.mu.Unlock()
	a.poll(ctx, sess)
}

func t881Logs(t *testing.T) *strings.Builder {
	t.Helper()
	var logs strings.Builder
	original := log.Writer()
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(original) })
	return &logs
}

// cadora: T-882 C1
func TestT882TokenExchangedAfterError(t *testing.T) {
	const (
		deviceCode = "t882-error-device-code-secret"
		access     = "t882-error-access-token-secret"
		refresh    = "t882-error-refresh-token-secret"
	)
	s, g := t806Store(t), t839Server(t)
	calls := 0
	g.token = func(*http.Request) string {
		calls++
		if calls < 3 {
			return "not json"
		}
		return fmt.Sprintf(`{"access_token":%q,"refresh_token":%q,"expires_in":28800,"refresh_token_expires_in":15897600}`, access, refresh)
	}
	a := t839Auth(s, g)
	(&t839Clock{}).install(a)
	logs := t881Logs(t)
	waits := 0
	observedError := false
	t881PollSession(t, a, deviceCode, func(context.Context, time.Duration) error {
		waits++
		if waits == 3 {
			observedError = t839Status(t, a).Error != ""
		}
		return nil
	})

	if calls != 3 || !observedError {
		t.Fatalf("expected an error poll followed by success, got %d polls", calls)
	}
	st := t839Status(t, a)
	if st.State != "connected" || st.Error != "" {
		t.Fatalf("successful exchange did not clear prior error: %+v", st)
	}
	out := logs.String()
	if !strings.Contains(out, "device_flow_token_exchanged") {
		t.Fatalf("expected token exchange log marker, got %q", out)
	}
	for _, secret := range []string{deviceCode, access, refresh} {
		if strings.Contains(out, secret) {
			t.Errorf("log leaked plaintext secret %q: %s", secret, out)
		}
	}
}

// cadora: T-882 C2
func TestT882TokenExchangedRepeatPoll(t *testing.T) {
	const (
		deviceCode = "t882-repeat-device-code-secret"
		access     = "t882-repeat-access-token-secret"
		refresh    = "t882-repeat-refresh-token-secret"
	)
	s, g := t806Store(t), t839Server(t)
	calls := 0
	g.token = func(*http.Request) string {
		calls++
		if calls == 1 {
			return `{"error":"authorization_pending"}`
		}
		return fmt.Sprintf(`{"access_token":%q,"refresh_token":%q,"expires_in":28800,"refresh_token_expires_in":15897600}`, access, refresh)
	}
	a := t839Auth(s, g)
	(&t839Clock{}).install(a)
	logs := t881Logs(t)

	waits := 0
	t881PollSession(t, a, deviceCode, func(context.Context, time.Duration) error {
		waits++
		if waits == 1 {
			return nil
		}
		return context.Canceled
	})
	first := t839Status(t, a)
	if first.State != "pending" || first.Error != "" || first.Device == nil {
		t.Fatalf("first poll changed pending status unexpectedly: %+v", first)
	}
	if calls != 1 {
		t.Fatalf("first poll made %d token requests, want 1", calls)
	}

	t881PollSession(t, a, deviceCode, func(context.Context, time.Duration) error { return nil })
	second := t839Status(t, a)
	if second.State != "connected" || second.Error != "" || second.Device != nil {
		t.Fatalf("second poll did not complete authorization cleanly: %+v", second)
	}
	if calls != 2 {
		t.Fatalf("expected exactly two polls, got %d", calls)
	}
	out := logs.String()
	if got := strings.Count(out, "device_flow_token_exchanged"); got != 1 {
		t.Fatalf("expected one successful token exchange log, got %d: %s", got, out)
	}
	for _, secret := range []string{deviceCode, access, refresh} {
		if strings.Contains(out, secret) {
			t.Errorf("log leaked plaintext secret %q: %s", secret, out)
		}
	}
}
