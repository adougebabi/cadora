package cadoraissue

import (
	"bytes"
	"context"
	"errors"
	"io"
	"log"
	"net/http"
	"strings"
	"testing"
	"time"

	"cadora/internal/ghissue"
)

type t865Transport func(*http.Request) (*http.Response, error)

func (f t865Transport) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

// cadora: T-865 C1 C2 C3 C4
func TestT865DeviceFlowResponseLogs(t *testing.T) {
	const deviceCode = "device-code-secret"
	const accessToken = "access-token-secret"
	const refreshToken = "refresh-token-secret"
	const requestID = "AB12:CD34:EF56:ABCD:1234"
	for _, tc := range []struct {
		name, body, mediaType string
		status                int
		stage                 string
		details               []string
	}{
		{"HTML", "<html>" + deviceCode + "</html>", "text/html; charset=utf-8", 502,
			"device_flow_invalid_response", []string{"status=502", "content_type=text/html ", "reason=not_json", "bytes=31"}},
		{"missing token", `{"refresh_token":"` + refreshToken + `","device_code":"` + deviceCode + `"}`, "application/json", 200,
			"device_flow_invalid_response", []string{"status=200", "reason=missing_token", "fields=device_code,refresh_token"}},
		{"invalid expiry", `{"access_token":"` + accessToken + `","expires_in":-1,"interval":5,"refresh_token":"` + refreshToken +
			`","refresh_token_expires_in":60,"scope":"repo","token_type":"bearer","user_code":"ABCD-1234","verification_uri":"https://github.com/login/device","unknown-field":"value"}`,
			"application/json", 200, "device_flow_invalid_response",
			[]string{"reason=invalid_expiry", "fields=access_token,expires_in,interval,refresh_token,refresh_token_expires_in,scope,token_type,user_code,verification_uri"}},
		{"no response", "", "", 0, "device_flow_network_error", nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var logs bytes.Buffer
			original := log.Writer()
			log.SetOutput(&logs)
			t.Cleanup(func() { log.SetOutput(original) })

			client := &ghissue.DeviceClient{ClientID: "client", HTTP: &http.Client{Transport: t865Transport(func(req *http.Request) (*http.Response, error) {
				if req.URL.Path != "/login/oauth/access_token" {
					t.Fatalf("unexpected request path %q", req.URL.Path)
				}
				if tc.status == 0 {
					return nil, errors.New("transport error with " + deviceCode)
				}
				header := make(http.Header)
				header.Set("Content-Type", tc.mediaType)
				header.Set("X-GitHub-Request-Id", requestID)
				return &http.Response{StatusCode: tc.status, Header: header, Body: io.NopCloser(strings.NewReader(tc.body))}, nil
			})}}
			waits := 0
			a := &Auth{Device: client, wait: func(context.Context, time.Duration) error {
				waits++
				if waits == 1 {
					return nil
				}
				return context.Canceled
			}}
			ctx, cancel := context.WithCancel(context.Background())
			a.poll(ctx, &deviceSession{
				code:    &ghissue.DeviceCode{DeviceCode: deviceCode, Interval: time.Second},
				expires: time.Now().Add(time.Minute), cancel: cancel,
			})
			line := logs.String()
			if waits != 2 || !strings.Contains(line, tc.stage+" ") {
				t.Fatalf("expected %s followed by another wait, got %d waits and logs %s", tc.stage, waits, line)
			}
			if tc.status != 0 {
				if strings.Contains(line, "device_flow_network_error") {
					t.Fatalf("response logged as a network error: %s", line)
				}
				for _, want := range append(tc.details, "path=/login/oauth/access_token", "request_id="+requestID) {
					if !strings.Contains(line, want) {
						t.Errorf("log missing %q: %s", want, line)
					}
				}
			} else if strings.Contains(line, "device_flow_invalid_response") {
				t.Fatalf("transport failure logged as invalid response: %s", line)
			}
			_, err := client.Poll(context.Background(), deviceCode, 0)
			var de *ghissue.DeviceError
			if !errors.As(err, &de) || de.Code != ghissue.DeviceUnreachable {
				t.Fatalf("expected unreachable device error, got %v", err)
			}
			for _, forbidden := range []string{deviceCode, accessToken, refreshToken, "unknown-field", "charset=", "<html>"} {
				if strings.Contains(line, forbidden) || strings.Contains(de.Raw+" "+de.Error(), forbidden) {
					t.Errorf("diagnostic contains %q", forbidden)
				}
			}
		})
	}
}
