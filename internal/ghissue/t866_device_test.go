package ghissue

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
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
