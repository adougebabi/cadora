package cadoraissue

import (
	"bytes"
	"context"
	"log"
	"net/http"
	"strings"
	"testing"
)

// cadora: T-863 C1 C2 C3
// cadora: T-863 C2
func TestT863DeviceFlowLogFormat(t *testing.T) {
	const deviceCode = "abcd-device-secret"
	const accessToken = "access-token-plaintext"
	const refreshToken = "refresh-token-plaintext"
	var out bytes.Buffer
	original := log.Writer()
	log.SetOutput(&out)
	t.Cleanup(func() { log.SetOutput(original) })
	for _, stage := range []string{
		"device_flow_wait", "device_flow_rate_limited", "device_flow_network_error",
		"device_flow_token_exchanged", "device_flow_account_fetch_failed",
		"device_flow_save_failed", "device_flow_save_ok", "device_flow_timeout",
	} {
		deviceFlowLog(stage, deviceCode, "count=2", "error=[redacted]")
	}
	text := out.String()
	for _, stage := range []string{"device_flow_wait", "device_flow_rate_limited", "device_flow_network_error", "device_flow_token_exchanged", "device_flow_account_fetch_failed", "device_flow_save_failed", "device_flow_save_ok", "device_flow_timeout"} {
		if !strings.Contains(text, stage) || !strings.Contains(text, "time=") {
			t.Fatalf("missing stage or time %q in %s", stage, text)
		}
	}
	for _, secret := range []string{deviceCode, accessToken, refreshToken, "client_secret", "access_token", "Authorization: Bearer"} {
		if strings.Contains(text, secret) {
			t.Fatalf("log contains sensitive value %q: %s", secret, text)
		}
	}
	if !strings.Contains(text, maskDeviceCode(deviceCode)) {
		t.Fatalf("log leaked or failed to mask credentials: %s", text)
	}
}

// cadora: T-863 C3 C4
func TestT863WaitLogIsCoalesced(t *testing.T) {
	s, g := t806Store(t), t839Server(t)
	a, clock := t839Auth(s, g), &t839Clock{}
	clock.install(a)
	answers := []string{`{"error":"authorization_pending"}`, t839Tokens}
	index := 0
	g.token = func(*http.Request) string {
		answer := answers[index]
		index++
		return answer
	}
	var out bytes.Buffer
	original := log.Writer()
	log.SetOutput(&out)
	t.Cleanup(func() { log.SetOutput(original) })
	if _, err := a.Connect(context.Background()); err != nil {
		t.Fatal(err)
	}
	t839Until(t, "device flow logs", func() bool { return strings.Contains(out.String(), "device_flow_save_ok") })
	if strings.Count(out.String(), "device_flow_wait") != 1 || !strings.Contains(out.String(), "count=1") || !strings.Contains(out.String(), "device_flow_token_exchanged") {
		t.Fatal(out.String())
	}
}
