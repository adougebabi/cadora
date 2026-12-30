package cadoraissue

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"testing"
	"time"

	"cadora/internal/ghissue"
)

func t873CaptureLogs(t *testing.T) *bytes.Buffer {
	t.Helper()
	var logs bytes.Buffer
	original := log.Writer()
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(original) })
	return &logs
}

func t873PollOnce(t *testing.T, a *Auth, deviceCode string) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	a.poll(ctx, &deviceSession{
		code:    &ghissue.DeviceCode{DeviceCode: deviceCode, Interval: time.Second},
		expires: time.Now().Add(time.Minute),
		cancel:  cancel,
	})
}

// cadora: T-873 C1
func TestDeviceTokenExchangeMissingResponseFieldT873(t *testing.T) {
	const (
		deviceCode  = "t873-device-code-secret"
		accessToken = "t873-access-token-secret"
	)
	s := t806Store(t)
	g := t839Server(t)
	g.token = func(*http.Request) string {
		// A valid successful response with no device_code or refresh_token field.
		return fmt.Sprintf(`{"access_token":%q,"expires_in":28800}`, accessToken)
	}
	a := t839Auth(s, g)
	clock := &t839Clock{}
	clock.install(a)
	logs := t873CaptureLogs(t)

	t873PollOnce(t, a, deviceCode)
	out := logs.String()
	if strings.TrimSpace(out) == "" || !strings.Contains(out, "device_flow_token_exchanged") {
		t.Fatalf("expected captured token exchange log, got %q", out)
	}
	for _, secret := range []string{deviceCode, accessToken} {
		if strings.Contains(out, secret) {
			t.Errorf("log leaked plaintext secret %q: %s", secret, out)
		}
	}
}

// cadora: T-873 C2
func TestDeviceTokenExchangeOAuthFailureRedactsT873(t *testing.T) {
	const (
		deviceCode = "t873-failed-device-code-secret"
		access     = "t873-failed-access-token-secret"
		refresh    = "t873-failed-refresh-token-secret"
	)
	s := t806Store(t)
	g := t839Server(t)
	g.token = func(*http.Request) string {
		return fmt.Sprintf(`{"error":"access_denied","error_description":%q}`, deviceCode+" "+access+" "+refresh)
	}
	a := t839Auth(s, g)
	clock := &t839Clock{}
	clock.install(a)
	logs := t873CaptureLogs(t)

	t873PollOnce(t, a, deviceCode)
	out := logs.String()
	if !strings.Contains(out, "device_flow_token_exchanged") || !strings.Contains(out, "status=failed") {
		t.Fatalf("expected captured failed token exchange log, got %q", out)
	}
	if strings.TrimSpace(out) == "" {
		t.Fatal("expected Auth.poll to write the OAuth failure log")
	}
	st := t839Status(t, a)
	_, pollErr := a.Device.Poll(context.Background(), deviceCode, a.RepoID)
	var deviceErr *ghissue.DeviceError
	if !errors.As(pollErr, &deviceErr) {
		t.Fatalf("expected OAuth response to produce *ghissue.DeviceError, got %T (%v)", pollErr, pollErr)
	}
	errText := fmt.Sprintf("%s %s %#v status=%s", pollErr, deviceErr.Raw, deviceErr, st.Error)
	for _, secret := range []string{deviceCode, access, refresh} {
		if strings.Contains(out, secret) {
			t.Errorf("log leaked plaintext secret %q: %s", secret, out)
		}
		if strings.Contains(errText, secret) {
			t.Errorf("error object leaked plaintext secret %q: %s", secret, errText)
		}
	}
}

// cadora: T-873 C3
func TestDeviceTokenExchangeRepeatedSameDeviceCodeT873(t *testing.T) {
	const (
		deviceCode = "t873-repeated-device-code-secret"
		access     = "t873-repeated-access-token-secret"
		refresh    = "t873-repeated-refresh-token-secret"
	)
	s := t806Store(t)
	g := t839Server(t)
	g.token = func(*http.Request) string {
		return fmt.Sprintf(`{"access_token":%q,"refresh_token":%q,"expires_in":28800,"refresh_token_expires_in":15897600}`, access, refresh)
	}
	a := t839Auth(s, g)
	clock := &t839Clock{}
	clock.install(a)
	logs := t873CaptureLogs(t)

	const exchanges = 3
	for range exchanges {
		t873PollOnce(t, a, deviceCode)
	}
	out := logs.String()
	if strings.TrimSpace(out) == "" {
		t.Fatal("expected Auth.poll to write token exchange logs")
	}
	if got := strings.Count(out, "device_flow_token_exchanged"); got != exchanges {
		t.Fatalf("expected %d successful token exchange log lines, got %d: %s", exchanges, got, out)
	}
	if got := g.count(t839Refresh); got != exchanges {
		t.Fatalf("expected %d actual token exchanges using the same device code, got %d", exchanges, got)
	}
	for _, secret := range []string{deviceCode, access, refresh} {
		if strings.Contains(out, secret) {
			t.Errorf("log leaked plaintext secret %q: %s", secret, out)
		}
	}
}
