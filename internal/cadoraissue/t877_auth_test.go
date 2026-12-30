package cadoraissue

import (
	"bytes"
	"context"
	"fmt"
	"log"
	"net/http"
	"strings"
	"testing"
	"time"

	"cadora/internal/ghissue"
)

func t877CaptureLogs(t *testing.T) *bytes.Buffer {
	t.Helper()
	var logs bytes.Buffer
	original := log.Writer()
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(original) })
	return &logs
}

func t877Poll(t *testing.T, a *Auth, deviceCode string) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	a.wait = func(context.Context, time.Duration) error { return nil }
	sess := &deviceSession{
		code:    &ghissue.DeviceCode{DeviceCode: deviceCode, Interval: time.Second},
		expires: time.Now().Add(time.Minute),
		cancel:  cancel,
	}
	a.mu.Lock()
	a.session = sess
	a.mu.Unlock()
	a.poll(ctx, sess)
}

// cadora: T-877 C1
func TestT877TokenExchangedStatus(t *testing.T) {
	const (
		deviceCode = "t877-device-code-secret"
		access     = "t877-access-token-secret"
		refresh    = "t877-refresh-token-secret"
	)
	s, g := t806Store(t), t839Server(t)
	g.token = func(*http.Request) string {
		return fmt.Sprintf(`{"access_token":%q,"refresh_token":%q,"expires_in":28800,"refresh_token_expires_in":15897600}`, access, refresh)
	}
	a := t839Auth(s, g)
	(&t839Clock{}).install(a)
	logs := t877CaptureLogs(t)
	if _, err := a.Device.Poll(context.Background(), deviceCode, a.RepoID); err != nil {
		t.Fatalf("expected Poll to accept successful token response, got %v", err)
	}

	t877Poll(t, a, deviceCode)

	st := t839Status(t, a)
	if st.Error != "" {
		t.Fatalf("successful token exchange left status error %q", st.Error)
	}
	if st.State != "connected" {
		t.Fatalf("expected connected status after token exchange, got %+v", st)
	}
	out := logs.String()
	if !strings.Contains(out, "device_flow_token_exchanged") {
		t.Fatalf("expected device_flow_token_exchanged log, got %q", out)
	}
	for _, secret := range []string{deviceCode, access, refresh} {
		if strings.Contains(out, secret) {
			t.Errorf("log leaked plaintext secret %q: %s", secret, out)
		}
	}
}

// cadora: T-877 C2
func TestT877UserInfoFailureAfterTokenExchanged(t *testing.T) {
	const (
		deviceCode = "t877-userinfo-device-code-secret"
		access     = "t877-userinfo-access-token-secret"
		refresh    = "t877-userinfo-refresh-token-secret"
	)
	s, g := t806Store(t), t839Server(t)
	g.token = func(*http.Request) string {
		return fmt.Sprintf(`{"access_token":%q,"refresh_token":%q,"expires_in":28800,"refresh_token_expires_in":15897600}`, access, refresh)
	}
	g.api = func(w http.ResponseWriter, r *http.Request, _ string) {
		if r.URL.Path == "/user" {
			http.Error(w, "userinfo unavailable", http.StatusInternalServerError)
			return
		}
		fmt.Fprint(w, `[]`)
	}
	a := t839Auth(s, g)
	(&t839Clock{}).install(a)
	logs := t877CaptureLogs(t)

	t877Poll(t, a, deviceCode)

	out := logs.String()
	if !strings.Contains(out, "device_flow_token_exchanged") || !strings.Contains(out, "device_flow_account_fetch_failed") {
		t.Fatalf("expected successful token exchange followed by account fetch failure markers, got %q", out)
	}
	for _, secret := range []string{deviceCode, access, refresh} {
		if strings.Contains(out, secret) {
			t.Errorf("log leaked plaintext secret %q: %s", secret, out)
		}
	}
}
