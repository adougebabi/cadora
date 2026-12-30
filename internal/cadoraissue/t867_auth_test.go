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

// cadora: T-871 C1
func TestDeviceTokenExchangedLogT867(t *testing.T) {
	const deviceCode = "t867-device-code-secret"
	const accessToken = "t867-access-token-secret"
	const refreshToken = "t867-refresh-token-secret"

	s := t806Store(t)
	g := t839Server(t)
	g.token = func(*http.Request) string {
		return fmt.Sprintf(
			`{"access_token":%q,"refresh_token":%q,"expires_in":28800,"refresh_token_expires_in":15897600}`,
			accessToken, refreshToken,
		)
	}
	a := t839Auth(s, g)
	clock := &t839Clock{}
	clock.install(a)

	var logs bytes.Buffer
	original := log.Writer()
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(original) })

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	a.poll(ctx, &deviceSession{
		code:    &ghissue.DeviceCode{DeviceCode: deviceCode, Interval: time.Second},
		expires: clock.now.Add(time.Minute),
		cancel:  cancel,
	})

	out := logs.String()
	if strings.TrimSpace(out) == "" {
		t.Fatal("expected non-empty device flow logs, got empty buffer")
	}
	if !strings.Contains(out, "device_flow_token_exchanged") {
		t.Fatalf("expected device_flow_token_exchanged in logs, got: %s", out)
	}
}

// cadora: T-871 C2
func TestDeviceTokenExchangedLogMaskedT867(t *testing.T) {
	const deviceCode = "t867-device-code-secret"
	const accessToken = "t867-access-token-secret"
	const refreshToken = "t867-refresh-token-secret"

	s := t806Store(t)
	g := t839Server(t)
	g.token = func(*http.Request) string {
		return fmt.Sprintf(
			`{"access_token":%q,"refresh_token":%q,"device_code":%q,"expires_in":28800,"refresh_token_expires_in":15897600}`,
			accessToken, refreshToken, deviceCode,
		)
	}
	a := t839Auth(s, g)
	clock := &t839Clock{}
	clock.install(a)

	var logs bytes.Buffer
	original := log.Writer()
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(original) })

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	tokens, pollErr := a.Device.Poll(ctx, deviceCode, a.RepoID)
	if pollErr != nil {
		t.Fatalf("expected successful token exchange, got error: %v", pollErr)
	}

	a.poll(ctx, &deviceSession{
		code:    &ghissue.DeviceCode{DeviceCode: deviceCode, Interval: time.Second},
		expires: clock.now.Add(time.Minute),
		cancel:  cancel,
	})

	out := logs.String()
	if strings.TrimSpace(out) == "" {
		t.Fatal("expected non-empty device flow logs, got empty buffer")
	}

	maskedCode := maskDeviceCode(deviceCode)
	if !strings.Contains(out, maskedCode) {
		t.Fatalf("expected masked device code %q in logs, got: %s", maskedCode, out)
	}

	st := t839Status(t, a)
	errText := fmt.Sprint(pollErr, " ", st.Error)
	for _, secret := range []string{deviceCode, accessToken, refreshToken, tokens.AccessToken, tokens.RefreshToken} {
		if secret == "" {
			continue
		}
		if strings.Contains(out, secret) {
			t.Errorf("logs leaked plaintext secret %q: %s", secret, out)
		}
		if strings.Contains(errText, secret) {
			t.Errorf("error object leaked plaintext secret %q: %s", secret, errText)
		}
	}
}
