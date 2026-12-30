package cadoraissue

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"cadora/internal/ghissue"
	"cadora/internal/store"
)

// cadora: T-870 C3
func TestDeviceFlowRedactsSecretsInLogsAndErrorsT866(t *testing.T) {
	const (
		deviceCode   = "device-code-secret-t866"
		accessToken  = "access-token-secret-t866"
		refreshToken = "refresh-token-secret-t866"
	)

	for _, tc := range []struct {
		name        string
		status      int
		contentType string
		body        string
		wantStage   string
		wantDetails []string
	}{
		{
			name:        "error_description echoes secrets",
			status:      http.StatusBadRequest,
			contentType: "application/json",
			body:        fmt.Sprintf(`{"error":"access_denied","error_description":"echo %s %s %s"}`, deviceCode, accessToken, refreshToken),
			wantStage:   "device_flow_token_exchanged",
			wantDetails: []string{"status=failed"},
		},
		{
			name:        "empty error field",
			status:      http.StatusBadRequest,
			contentType: "application/json",
			body:        fmt.Sprintf(`{"error":"","error_description":"echo %s","access_token":"%s","refresh_token":"%s","device_code":"%s"}`, deviceCode, accessToken, refreshToken, deviceCode),
			wantStage:   "device_flow_invalid_response",
			wantDetails: []string{"reason=unexpected_status", "status=400"},
		},
		{
			name:        "empty body",
			status:      http.StatusBadGateway,
			contentType: "text/plain",
			body:        "",
			wantStage:   "device_flow_invalid_response",
			wantDetails: []string{"reason=not_json", "status=502", "bytes=0"},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var calls int
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Path != "/login/oauth/access_token" {
					t.Errorf("unexpected request path %q, want /login/oauth/access_token", r.URL.Path)
					http.Error(w, "not found", http.StatusNotFound)
					return
				}
				if r.Method != http.MethodPost {
					t.Errorf("unexpected request method %q, want POST", r.Method)
					http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
					return
				}
				calls++
				if tc.contentType != "" {
					w.Header().Set("Content-Type", tc.contentType)
				}
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			}))
			t.Cleanup(srv.Close)

			var logs bytes.Buffer
			original := log.Writer()
			log.SetOutput(&logs)
			t.Cleanup(func() { log.SetOutput(original) })

			client := &ghissue.DeviceClient{
				BaseURL:  srv.URL,
				ClientID: "app-id",
				HTTP:     srv.Client(),
			}
			waits := 0
			a := &Auth{
				Store:  &store.Store{},
				Device: client,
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
				code:    &ghissue.DeviceCode{DeviceCode: deviceCode, Interval: time.Second},
				expires: time.Now().Add(time.Minute),
				cancel:  cancel,
			})

			if calls != 1 {
				t.Fatalf("expected 1 poll request from Auth.poll, got %d", calls)
			}
			logOutput := logs.String()
			if strings.TrimSpace(logOutput) == "" {
				t.Fatalf("expected Auth.poll to write a log line, got empty log output")
			}
			if !strings.Contains(logOutput, tc.wantStage+" ") {
				t.Fatalf("expected log stage %q in Auth.poll output, got %q", tc.wantStage, logOutput)
			}
			if !strings.Contains(logOutput, "device_code="+maskDeviceCode(deviceCode)) {
				t.Errorf("expected masked device_code in log output, got %q", logOutput)
			}
			for _, want := range tc.wantDetails {
				if !strings.Contains(logOutput, want) {
					t.Errorf("expected %q in log output, got %q", want, logOutput)
				}
			}

			_, err := client.Poll(context.Background(), deviceCode, 0)
			var de *ghissue.DeviceError
			if !errors.As(err, &de) {
				t.Fatalf("expected *ghissue.DeviceError from Poll, got %T (%v)", err, err)
			}
			errSummary := fmt.Sprintf("%s %s %#v", err.Error(), de.Raw, de)
			for _, secret := range []string{deviceCode, accessToken, refreshToken} {
				if strings.Contains(logOutput, secret) {
					t.Errorf("log output leaked plaintext secret %q: %q", secret, logOutput)
				}
				if strings.Contains(errSummary, secret) {
					t.Errorf("error object leaked plaintext secret %q: %q", secret, errSummary)
				}
			}
		})
	}
}
