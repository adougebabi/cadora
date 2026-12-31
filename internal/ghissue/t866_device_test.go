package ghissue

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func newT866TokenServer(t *testing.T, respond func(w http.ResponseWriter)) (*httptest.Server, *int) {
	t.Helper()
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
		respond(w)
	}))
	t.Cleanup(srv.Close)
	return srv, &calls
}

// cadora: T-870 C1
func TestDeviceOAuthErrorClassificationT866(t *testing.T) {
	for _, tc := range []struct {
		name         string
		status       int
		body         string
		wantCode     string
		wantRaw      string
		wantInterval time.Duration
	}{
		{
			name:     "400 access_denied",
			status:   http.StatusBadRequest,
			body:     `{"error":"access_denied","error_description":"The user has denied your application access."}`,
			wantCode: DeviceDenied,
			wantRaw:  "access_denied",
		},
		{
			name:     "403 access_denied",
			status:   http.StatusForbidden,
			body:     `{"error":"access_denied"}`,
			wantCode: DeviceDenied,
			wantRaw:  "access_denied",
		},
		{
			name:     "400 expired_token",
			status:   http.StatusBadRequest,
			body:     `{"error":"expired_token","error_description":"The device code has expired."}`,
			wantCode: DeviceExpired,
			wantRaw:  "expired_token",
		},
		{
			name:         "429 slow_down",
			status:       http.StatusTooManyRequests,
			body:         `{"error":"slow_down","interval":10}`,
			wantCode:     DeviceSlowDown,
			wantRaw:      "slow_down",
			wantInterval: 10 * time.Second,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv, calls := newT866TokenServer(t, func(w http.ResponseWriter) {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			})
			client := DeviceClient{
				BaseURL:  srv.URL,
				ClientID: "app-id",
				HTTP:     srv.Client(),
			}
			tokens, err := client.Poll(context.Background(), "device-code-t866", 0)
			if *calls != 1 {
				t.Fatalf("expected 1 request to /login/oauth/access_token, got %d", *calls)
			}
			if tokens != nil {
				t.Fatalf("expected nil tokens, got %#v", tokens)
			}
			var de *DeviceError
			if !errors.As(err, &de) {
				t.Fatalf("expected *DeviceError, got %T (%v)", err, err)
			}
			if de.InvalidResponse {
				t.Fatalf("expected OAuth error (InvalidResponse=false), got InvalidResponse=true (raw=%q)", de.Raw)
			}
			if de.Code != tc.wantCode {
				t.Fatalf("expected Code=%q, got %q (raw=%q)", tc.wantCode, de.Code, de.Raw)
			}
			if de.Raw != tc.wantRaw {
				t.Fatalf("expected Raw=%q, got %q", tc.wantRaw, de.Raw)
			}
			if de.Interval != tc.wantInterval {
				t.Fatalf("expected Interval=%v, got %v", tc.wantInterval, de.Interval)
			}
		})
	}
}

// cadora: T-870 C2
func TestDeviceTruncatedJSONInvalidT866(t *testing.T) {
	for _, tc := range []struct {
		name        string
		status      int
		contentType string
		body        string
	}{
		{
			name:        "non-2xx HTML 502",
			status:      http.StatusBadGateway,
			contentType: "text/html; charset=utf-8",
			body:        `<html><body><h1>502 Bad Gateway</h1></body></html>`,
		},
		{
			name:        "non-2xx HTML 400",
			status:      http.StatusBadRequest,
			contentType: "text/html",
			body:        `<!doctype html><html><body>Bad Request</body></html>`,
		},
		{
			name:        "non-2xx truncated mid error value",
			status:      http.StatusBadRequest,
			contentType: "application/json",
			body:        `{"error":"access_den`,
		},
		{
			name:        "non-2xx truncated after complete error field",
			status:      http.StatusBadGateway,
			contentType: "application/json",
			body:        `{"error":"access_denied","error_description":"user den`,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv, calls := newT866TokenServer(t, func(w http.ResponseWriter) {
				if tc.contentType != "" {
					w.Header().Set("Content-Type", tc.contentType)
				}
				w.WriteHeader(tc.status)
				_, _ = w.Write([]byte(tc.body))
			})
			client := DeviceClient{
				BaseURL:  srv.URL,
				ClientID: "app-id",
				HTTP:     srv.Client(),
			}
			tokens, err := client.Poll(context.Background(), "device-code-t866", 0)
			if *calls != 1 {
				t.Fatalf("expected 1 request to /login/oauth/access_token, got %d", *calls)
			}
			if tokens != nil {
				t.Fatalf("expected nil tokens, got %#v", tokens)
			}
			var de *DeviceError
			if !errors.As(err, &de) {
				t.Fatalf("expected *DeviceError, got %T (%v)", err, err)
			}
			if !de.InvalidResponse {
				t.Fatalf("expected InvalidResponse=true, got false (code=%q raw=%q)", de.Code, de.Raw)
			}
			if de.Code != DeviceUnreachable {
				t.Fatalf("expected Code=%q, got %q", DeviceUnreachable, de.Code)
			}
			if !strings.Contains(de.Raw, "reason=not_json") {
				t.Fatalf("expected Raw to contain reason=not_json, got %q", de.Raw)
			}
		})
	}
}

type t866DeviceRequest struct {
	method   string
	path     string
	form     url.Values
	parseErr error
}

func newT866DeviceServer(t *testing.T, contentType string, status int, body string) (*httptest.Server, *t866DeviceRequest) {
	t.Helper()
	var got t866DeviceRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got.method = r.Method
		got.path = r.URL.Path
		if r.URL.Path != "/login/oauth/access_token" {
			http.NotFound(w, r)
			return
		}
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		got.parseErr = r.ParseForm()
		got.form = r.PostForm
		w.Header().Set("Content-Type", contentType)
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}))
	return server, &got
}

func assertT866DeviceRequest(t *testing.T, got *t866DeviceRequest, wantDeviceCode string) {
	t.Helper()
	if got.method != http.MethodPost || got.path != "/login/oauth/access_token" {
		t.Fatalf("expected POST /login/oauth/access_token, got %s %s", got.method, got.path)
	}
	if got.parseErr != nil {
		t.Fatalf("failed to parse request form: %v", got.parseErr)
	}
	if got.form.Get("grant_type") != "urn:ietf:params:oauth:grant-type:device_code" {
		t.Fatalf("expected grant_type device_code, got %q", got.form.Get("grant_type"))
	}
	if got.form.Get("client_id") != "app-id" {
		t.Fatalf("expected client_id app-id, got %q", got.form.Get("client_id"))
	}
	if got.form.Get("device_code") != wantDeviceCode {
		t.Fatalf("expected device_code %q, got %q", wantDeviceCode, got.form.Get("device_code"))
	}
}

// cadora: T-866 C1
// cadora: T-866 C2
// cadora: T-866 C3
func TestDeviceNon2xxOAuthErrorT866(t *testing.T) {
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
				server, got := newT866DeviceServer(t, "application/json", tc.status, tc.body)
				defer server.Close()

				client := DeviceClient{BaseURL: server.URL, ClientID: "app-id", HTTP: server.Client()}
				_, err := client.Poll(context.Background(), submittedDeviceCode, 0)

				assertT866DeviceRequest(t, got, submittedDeviceCode)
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

	t.Run("non-2xx non-JSON or truncated JSON body still classified as invalid response", func(t *testing.T) {
		for _, tc := range []struct {
			name        string
			status      int
			contentType string
			body        string
			wantReason  string
		}{
			{
				name:        "403 HTML body",
				status:      http.StatusForbidden,
				contentType: "text/html",
				body:        "<html><body>Forbidden " + submittedDeviceCode + "</body></html>",
				wantReason:  "reason=not_json",
			},
			{
				name:        "502 HTML body",
				status:      http.StatusBadGateway,
				contentType: "text/html",
				body:        "<html><body>Bad Gateway</body></html>",
				wantReason:  "reason=not_json",
			},
			{
				name:        "502 truncated JSON body",
				status:      http.StatusBadGateway,
				contentType: "application/json",
				body:        `{"error":"access_`,
				wantReason:  "reason=not_json",
			},
			{
				name:        "503 JSON without error field",
				status:      http.StatusServiceUnavailable,
				contentType: "application/json",
				body:        `{"message":"Service Unavailable"}`,
				wantReason:  "reason=unexpected_status",
			},
		} {
			t.Run(tc.name, func(t *testing.T) {
				server, got := newT866DeviceServer(t, tc.contentType, tc.status, tc.body)
				defer server.Close()

				client := DeviceClient{BaseURL: server.URL, ClientID: "app-id", HTTP: server.Client()}
				_, err := client.Poll(context.Background(), submittedDeviceCode, 0)

				assertT866DeviceRequest(t, got, submittedDeviceCode)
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

// cadora: T-866 C3
func TestDeviceTokenResponseLogAndErrorRedactionT866(t *testing.T) {
	const (
		submittedDeviceCode = "0537secretdevicecodefort866redaction90"
		leakedAccessToken   = "gho_secret_access_token_t866_log_check"
		leakedDeviceCode    = "0537leakedbodydevicecodefort866check90"
	)

	for _, tc := range []struct {
		name     string
		status   int
		body     string
		wantCode string
	}{
		{
			name:     "403 access_denied with plaintext token and device_code",
			status:   http.StatusForbidden,
			body:     fmt.Sprintf(`{"error":"access_denied","access_token":%q,"device_code":%q}`, leakedAccessToken, leakedDeviceCode),
			wantCode: DeviceDenied,
		},
		{
			name:     "200 invalid expiry with plaintext token and device_code",
			status:   http.StatusOK,
			body:     fmt.Sprintf(`{"access_token":%q,"device_code":%q,"expires_in":-1}`, leakedAccessToken, leakedDeviceCode),
			wantCode: DeviceUnreachable,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var logs bytes.Buffer
			original := log.Writer()
			log.SetOutput(&logs)
			t.Cleanup(func() { log.SetOutput(original) })

			server, got := newT866DeviceServer(t, "application/json", tc.status, tc.body)
			defer server.Close()

			client := DeviceClient{BaseURL: server.URL, ClientID: "app-id", HTTP: server.Client()}
			_, err := client.Poll(context.Background(), submittedDeviceCode, 0)

			assertT866DeviceRequest(t, got, submittedDeviceCode)
			var de *DeviceError
			if !errors.As(err, &de) || de.Code != tc.wantCode {
				t.Fatalf("expected *DeviceError with code %s, got %#v", tc.wantCode, err)
			}

			logText := logs.String()
			renderedErr := fmt.Sprintf("%#v", err)
			for _, secret := range []string{submittedDeviceCode, leakedAccessToken, leakedDeviceCode} {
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
