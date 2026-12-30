package ghissue

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// cadora: T-866 C1
// cadora: T-866 C2
// cadora: T-866 C3
func TestDeviceNon2xxOAuthErrorClassification(t *testing.T) {
	const (
		submittedDeviceCode = "secret-device-code-t866"
		leakedAccessToken   = "gho_secret_access_token_t866"
		leakedDeviceCode    = "gho_secret_device_code_t866"
	)

	t.Run("non-2xx valid JSON OAuth error classified as OAuth error", func(t *testing.T) {
		for _, tc := range []struct {
			name     string
			status   int
			body     string
			wantCode string
			wantRaw  string
		}{
			{
				name:     "403 access_denied with tokens in body",
				status:   http.StatusForbidden,
				body:     fmt.Sprintf(`{"error":"access_denied","access_token":%q,"device_code":%q}`, leakedAccessToken, leakedDeviceCode),
				wantCode: DeviceDenied,
				wantRaw:  "access_denied",
			},
			{
				name:     "429 expired_token with tokens in body",
				status:   http.StatusTooManyRequests,
				body:     fmt.Sprintf(`{"error":"expired_token","access_token":%q,"device_code":%q}`, leakedAccessToken, leakedDeviceCode),
				wantCode: DeviceExpired,
				wantRaw:  "expired_token",
			},
		} {
			t.Run(tc.name, func(t *testing.T) {
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					w.Header().Set("Content-Type", "application/json")
					w.WriteHeader(tc.status)
					_, _ = io.WriteString(w, tc.body)
				}))
				defer server.Close()

				client := DeviceClient{BaseURL: server.URL, ClientID: "app-id", HTTP: server.Client()}
				_, err := client.Poll(context.Background(), submittedDeviceCode, 0)

				var de *DeviceError
				if !errors.As(err, &de) {
					t.Fatalf("expected *DeviceError, got %T (%v)", err, err)
				}
				if de.Code != tc.wantCode {
					t.Fatalf("expected code %s, got %s (raw=%q)", tc.wantCode, de.Code, de.Raw)
				}
				if de.InvalidResponse {
					t.Fatalf("expected InvalidResponse=false for OAuth error, got true (raw=%q)", de.Raw)
				}
				if de.Raw != tc.wantRaw {
					t.Fatalf("expected raw %q, got %q", tc.wantRaw, de.Raw)
				}
				for _, forbidden := range []string{"unexpected_status", "invalid_response", "not_json"} {
					if strings.Contains(de.Raw, forbidden) {
						t.Errorf("OAuth error raw should not contain %q: %q", forbidden, de.Raw)
					}
				}
				rendered := fmt.Sprintf("%#v", err)
				for _, secret := range []string{submittedDeviceCode, leakedAccessToken, leakedDeviceCode} {
					if strings.Contains(err.Error(), secret) || strings.Contains(de.Raw, secret) || strings.Contains(rendered, secret) {
						t.Errorf("error or diagnostic log exposed secret %q", secret)
					}
				}
			})
		}
	})

	t.Run("non-2xx non-JSON body still classified as invalid response", func(t *testing.T) {
		for _, tc := range []struct {
			name       string
			status     int
			body       string
			wantReason string
		}{
			{
				name:       "403 HTML body",
				status:     http.StatusForbidden,
				body:       "<html><body>Forbidden " + submittedDeviceCode + "</body></html>",
				wantReason: "reason=not_json",
			},
			{
				name:       "502 HTML body",
				status:     http.StatusBadGateway,
				body:       "<html><body>Bad Gateway</body></html>",
				wantReason: "reason=not_json",
			},
			{
				name:       "503 JSON without error field",
				status:     http.StatusServiceUnavailable,
				body:       `{"message":"Service Unavailable"}`,
				wantReason: "reason=unexpected_status",
			},
		} {
			t.Run(tc.name, func(t *testing.T) {
				server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
					w.Header().Set("Content-Type", "text/html")
					w.WriteHeader(tc.status)
					_, _ = io.WriteString(w, tc.body)
				}))
				defer server.Close()

				client := DeviceClient{BaseURL: server.URL, ClientID: "app-id", HTTP: server.Client()}
				_, err := client.Poll(context.Background(), submittedDeviceCode, 0)

				var de *DeviceError
				if !errors.As(err, &de) {
					t.Fatalf("expected *DeviceError, got %T (%v)", err, err)
				}
				if de.Code != DeviceUnreachable {
					t.Fatalf("expected code %s, got %s", DeviceUnreachable, de.Code)
				}
				if !de.InvalidResponse {
					t.Fatalf("expected InvalidResponse=true, got false (raw=%q)", de.Raw)
				}
				if !strings.Contains(de.Raw, tc.wantReason) {
					t.Fatalf("expected raw to contain %q, got %q", tc.wantReason, de.Raw)
				}
				if strings.Contains(fmt.Sprintf("%#v", err), submittedDeviceCode) {
					t.Errorf("error exposed submitted device code")
				}
			})
		}
	})
}
