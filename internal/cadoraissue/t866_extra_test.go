package cadoraissue

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"cadora/internal/ghissue"
	"cadora/internal/store"
)

// cadora: T-866 C3
func TestT866DeviceFlowAuthLogsRedactSecrets(t *testing.T) {
	const (
		submittedDeviceCode = "0537secretdevicecodeforauthlogredaction90"
		leakedAccessToken   = "gho_secret_access_token_t866_cadoraissue"
		leakedBodyCode      = "0537leakedbodydevicecodeforauthlogcheck90"
	)
	wantMaskedCode := "device_code=" + maskDeviceCode(submittedDeviceCode)

	for _, tc := range []struct {
		name            string
		status          int
		mediaType       string
		body            string
		wantStage       string
		wantCode        string
		wantLogSubstr   string
		wantBodySecrets []string
	}{
		{
			name:            "200 successful token exchange with plaintext token and device_code",
			status:          http.StatusOK,
			mediaType:       "application/json",
			body:            fmt.Sprintf(`{"access_token":%q,"device_code":%q,"token_type":"bearer","expires_in":3600}`, leakedAccessToken, leakedBodyCode),
			wantStage:       "device_flow_token_exchanged",
			wantLogSubstr:   "status=ok",
			wantBodySecrets: []string{leakedAccessToken, leakedBodyCode},
		},
		{
			name:            "403 access_denied with tokens in response body",
			status:          http.StatusForbidden,
			mediaType:       "application/json",
			body:            fmt.Sprintf(`{"error":"access_denied","access_token":%q,"device_code":%q}`, leakedAccessToken, leakedBodyCode),
			wantStage:       "device_flow_token_exchanged",
			wantCode:        ghissue.DeviceDenied,
			wantBodySecrets: []string{leakedAccessToken, leakedBodyCode},
		},
		{
			name:            "200 invalid expiry token response with tokens in body",
			status:          http.StatusOK,
			mediaType:       "application/json",
			body:            fmt.Sprintf(`{"access_token":%q,"device_code":%q,"expires_in":-1}`, leakedAccessToken, leakedBodyCode),
			wantStage:       "device_flow_invalid_response",
			wantCode:        ghissue.DeviceUnreachable,
			wantBodySecrets: []string{leakedAccessToken, leakedBodyCode},
		},
		{
			name:            "403 error_description echoing plaintext token and device_code",
			status:          http.StatusForbidden,
			mediaType:       "application/json",
			body:            fmt.Sprintf(`{"error":"access_denied","error_description":"token=%s device_code=%s"}`, leakedAccessToken, leakedBodyCode),
			wantStage:       "device_flow_token_exchanged",
			wantCode:        ghissue.DeviceDenied,
			wantBodySecrets: []string{leakedAccessToken, leakedBodyCode},
		},
		{
			name:            "403 unknown error field containing plaintext token and device_code",
			status:          http.StatusForbidden,
			mediaType:       "application/json",
			body:            fmt.Sprintf(`{"error":"%s %s","access_token":%q,"device_code":%q}`, leakedAccessToken, leakedBodyCode, leakedAccessToken, leakedBodyCode),
			wantStage:       "device_flow_invalid_response",
			wantCode:        ghissue.DeviceUnreachable,
			wantLogSubstr:   "oauth_error=GitHub returned an OAuth error",
			wantBodySecrets: []string{leakedAccessToken, leakedBodyCode},
		},
		{
			name:            "403 empty error field with tokens in body",
			status:          http.StatusForbidden,
			mediaType:       "application/json",
			body:            fmt.Sprintf(`{"error":"","access_token":%q,"device_code":%q}`, leakedAccessToken, leakedBodyCode),
			wantStage:       "device_flow_invalid_response",
			wantCode:        ghissue.DeviceUnreachable,
			wantBodySecrets: []string{leakedAccessToken, leakedBodyCode},
		},
		{
			name:      "502 empty response body",
			status:    http.StatusBadGateway,
			mediaType: "text/plain",
			body:      "",
			wantStage: "device_flow_invalid_response",
			wantCode:  ghissue.DeviceUnreachable,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			for _, secret := range tc.wantBodySecrets {
				if !strings.Contains(tc.body, secret) {
					t.Fatalf("test fixture body must contain plaintext secret %q", secret)
				}
			}

			var logs bytes.Buffer
			original := log.Writer()
			log.SetOutput(&logs)
			t.Cleanup(func() { log.SetOutput(original) })

			var gotMethod, gotPath string
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Method == http.MethodGet && r.URL.Path == "/user" {
					w.Header().Set("Content-Type", "application/json")
					_, _ = io.WriteString(w, `{"login":"octocat"}`)
					return
				}
				gotMethod = r.Method
				gotPath = r.URL.Path
				if r.URL.Path != "/login/oauth/access_token" {
					http.NotFound(w, r)
					return
				}
				if r.Method != http.MethodPost {
					w.WriteHeader(http.StatusMethodNotAllowed)
					return
				}
				w.Header().Set("Content-Type", tc.mediaType)
				w.WriteHeader(tc.status)
				_, _ = io.WriteString(w, tc.body)
			}))
			defer server.Close()

			client := &ghissue.DeviceClient{BaseURL: server.URL, ClientID: "app-id", HTTP: server.Client()}
			waits := 0
			a := &Auth{
				Store:      &store.Store{},
				APIBaseURL: server.URL,
				Device:     client,
				wait: func(context.Context, time.Duration) error {
					waits++
					if waits == 1 {
						return nil
					}
					return context.Canceled
				},
			}
			ctx, cancel := context.WithCancel(context.Background())
			defer cancel()

			a.poll(ctx, &deviceSession{
				code:    &ghissue.DeviceCode{DeviceCode: submittedDeviceCode, Interval: time.Second},
				expires: time.Now().Add(time.Minute),
				cancel:  cancel,
			})

			if gotMethod != http.MethodPost || gotPath != "/login/oauth/access_token" {
				t.Fatalf("expected POST /login/oauth/access_token, got %s %s", gotMethod, gotPath)
			}

			logText := logs.String()
			if !strings.Contains(logText, tc.wantStage+" ") {
				t.Fatalf("expected log stage %q, got logs: %s", tc.wantStage, logText)
			}
			if !strings.Contains(logText, wantMaskedCode) {
				t.Fatalf("expected masked device code %q in logs: %s", wantMaskedCode, logText)
			}
			if tc.wantLogSubstr != "" && !strings.Contains(logText, tc.wantLogSubstr) {
				t.Fatalf("expected log substring %q, got logs: %s", tc.wantLogSubstr, logText)
			}

			tokens, err := client.Poll(context.Background(), submittedDeviceCode, 0)
			if tc.wantCode == "" {
				if err != nil {
					t.Fatalf("expected nil error on token exchange success, got %v", err)
				}
				if tokens == nil || tokens.AccessToken != leakedAccessToken {
					t.Fatalf("expected access token %q, got %#v", leakedAccessToken, tokens)
				}
				for _, secret := range []string{submittedDeviceCode, leakedAccessToken, leakedBodyCode} {
					if strings.Contains(logText, secret) {
						t.Errorf("log output exposed plaintext secret %q: %s", secret, logText)
					}
				}
				return
			}
			var de *ghissue.DeviceError
			if !errors.As(err, &de) || de.Code != tc.wantCode {
				t.Fatalf("expected *DeviceError with code %s, got %#v", tc.wantCode, err)
			}
			if tc.wantLogSubstr != "" && !strings.Contains(de.Raw, tc.wantLogSubstr) {
				t.Fatalf("expected error raw substring %q, got %q", tc.wantLogSubstr, de.Raw)
			}

			renderedErr := fmt.Sprintf("%#v", err)
			for _, secret := range []string{submittedDeviceCode, leakedAccessToken, leakedBodyCode} {
				if strings.Contains(logText, secret) {
					t.Errorf("log output exposed plaintext secret %q: %s", secret, logText)
				}
				if strings.Contains(err.Error(), secret) || strings.Contains(de.Raw, secret) || strings.Contains(renderedErr, secret) {
					t.Errorf("error object exposed plaintext secret %q", secret)
				}
			}
		})
	}
}
