package ghissue

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestDeviceRequests(t *testing.T) {
	const deviceCode = "device+code&secret"
	const refreshToken = "refresh+token&secret"
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost || r.URL.RawQuery != "" {
			t.Error("expected POST with no URL query")
		}
		if r.Header.Get("Accept") != "application/json" || r.Header.Get("Content-Type") != "application/x-www-form-urlencoded" {
			t.Error("expected JSON response and form request headers")
		}
		if err := r.ParseForm(); err != nil {
			t.Error("could not parse request form")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		want := url.Values{"client_id": {"app-id"}}
		switch {
		case r.URL.Path == "/login/device/code":
			io.WriteString(w, `{"device_code":"device+code&secret","user_code":"ABCD-EFGH","verification_uri":"https://github.com/login/device","expires_in":900}`)
		case r.URL.Path == "/login/oauth/access_token" && r.PostForm.Get("grant_type") == "refresh_token":
			want.Set("grant_type", "refresh_token")
			want.Set("refresh_token", refreshToken)
			io.WriteString(w, `{"access_token":"rotated","refresh_token":"rotated-refresh","expires_in":0}`)
		case r.URL.Path == "/login/oauth/access_token":
			want.Set("grant_type", "urn:ietf:params:oauth:grant-type:device_code")
			want.Set("device_code", deviceCode)
			if r.PostForm.Has("repository_id") {
				want.Set("repository_id", "1491056183")
				io.WriteString(w, `{"access_token":"access","refresh_token":"refresh","expires_in":28800,"refresh_token_expires_in":15897600}`)
			} else {
				io.WriteString(w, `{"access_token":"unscoped"}`)
			}
		default:
			t.Errorf("unexpected device endpoint %q", r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
		if !reflect.DeepEqual(r.PostForm, want) {
			t.Error("incorrect form fields or values")
		}
	}))
	defer server.Close()

	client := DeviceClient{BaseURL: server.URL + "/", ClientID: "app-id", HTTP: server.Client()}
	ctx := context.Background()
	code, err := client.Start(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if code.DeviceCode != deviceCode || code.UserCode != "ABCD-EFGH" ||
		code.VerificationURI != "https://github.com/login/device" ||
		code.ExpiresIn != 15*time.Minute || code.Interval != 5*time.Second {
		t.Fatal("incorrect device authorization details")
	}

	before := time.Now()
	tokens, err := client.Poll(ctx, code.DeviceCode, 1491056183)
	if err != nil {
		t.Fatal(err)
	}
	after := time.Now()
	for _, expiry := range []struct {
		at       time.Time
		duration time.Duration
	}{
		{tokens.AccessExpiresAt, 8 * time.Hour},
		{tokens.RefreshExpiresAt, 184 * 24 * time.Hour},
	} {
		if expiry.at.Before(before.Add(expiry.duration)) || expiry.at.After(after.Add(expiry.duration)) {
			t.Fatalf("incorrect expiration time %v", expiry.at)
		}
	}
	if tokens.AccessToken != "access" || tokens.RefreshToken != "refresh" {
		t.Fatal("incorrect credentials returned by poll")
	}

	tokens, err = client.Poll(ctx, code.DeviceCode, 0)
	if err != nil {
		t.Fatal(err)
	}
	if tokens.AccessToken != "unscoped" || !tokens.AccessExpiresAt.IsZero() {
		t.Fatal("poll should omit a zero repository ID and return a zero time for missing expiration")
	}

	tokens, err = client.Refresh(ctx, refreshToken)
	if err != nil {
		t.Fatal(err)
	}
	if tokens.AccessToken != "rotated" || tokens.RefreshToken != "rotated-refresh" ||
		!tokens.AccessExpiresAt.IsZero() || !tokens.RefreshExpiresAt.IsZero() {
		t.Fatal("refresh should return the new credentials and zero times for absent or zero expiration")
	}
}

func TestDeviceErrorCodes(t *testing.T) {
	for _, tc := range []struct {
		remote   string
		code     string
		interval string
		want     time.Duration
	}{
		{"authorization_pending", "PENDING", "", 0},
		{"slow_down", "SLOW_DOWN", `,"interval":10`, 10 * time.Second},
		{"slow_down", "SLOW_DOWN", "", 0},
		{"expired_token", "EXPIRED", "", 0},
		{"incorrect_device_code", "EXPIRED", "", 0},
		{"bad_verification_code", "EXPIRED", "", 0},
		{"access_denied", "DENIED", "", 0},
		{"device_flow_disabled", "DISABLED", "", 0},
		{"bad_refresh_token", "BAD_REFRESH", "", 0},
		{"incorrect_client_credentials", "BAD_CLIENT", "", 0},
		{"unknown_oauth_error", "UNREACHABLE", "", 0},
	} {
		t.Run(tc.remote+tc.want.String(), func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				fmt.Fprintf(w, `{"error":%q,"access_token":123%s}`, tc.remote, tc.interval)
			}))
			defer server.Close()
			client := DeviceClient{BaseURL: server.URL, ClientID: "app-id"}
			ctx := context.Background()
			var err error
			switch tc.code {
			case "DISABLED":
				_, err = client.Start(ctx)
			case "BAD_REFRESH":
				_, err = client.Refresh(ctx, "refresh")
			default:
				_, err = client.Poll(ctx, "device", 1491056183)
			}
			var deviceErr *DeviceError
			if !errors.As(err, &deviceErr) || deviceErr.Code != tc.code || deviceErr.Interval != tc.want || deviceErr.Message == "" {
				t.Fatalf("expected device error %s with interval %v, got %#v", tc.code, tc.want, err)
			}
		})
	}
}

type deviceRoundTripper func(*http.Request) (*http.Response, error)

func (f deviceRoundTripper) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestDeviceErrorsHideSecrets(t *testing.T) {
	const secrets = "echoed-device echoed-access echoed-refresh"
	for _, tc := range []struct {
		name   string
		status int
		body   string
		code   string
	}{
		{"transport", 0, "", "UNREACHABLE"},
		{"unexpected status", http.StatusBadGateway, secrets, "UNREACHABLE"},
		{"unknown OAuth error", http.StatusOK, `{"error":"` + secrets + `"}`, "UNREACHABLE"},
		{"malformed token response", http.StatusOK, `{"access_token":"echoed-access","expires_in":"echoed-refresh"}`, "UNREACHABLE"},
		{"known OAuth error", http.StatusOK, `{"error":"bad_refresh_token","error_description":"` + secrets + `"}`, "BAD_REFRESH"},
		{"redirect", http.StatusTemporaryRedirect, secrets, "UNREACHABLE"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			calls := 0
			client := DeviceClient{ClientID: "app-id", HTTP: &http.Client{Transport: deviceRoundTripper(func(req *http.Request) (*http.Response, error) {
				calls++
				if req.URL.String() != "https://github.com/login/oauth/access_token" {
					t.Error("incorrect default endpoint or unexpected redirect")
				}
				deadline, ok := req.Context().Deadline()
				if remaining := time.Until(deadline); !ok || remaining <= 0 || remaining > 15*time.Second {
					t.Error("missing 15-second request timeout")
				}
				if tc.status == 0 {
					return nil, errors.New(secrets)
				}
				return &http.Response{
					StatusCode: tc.status,
					Header:     http.Header{"Location": {"https://other.example/echoed-device"}},
					Body:       io.NopCloser(strings.NewReader(tc.body)),
				}, nil
			})}}
			var out *DeviceTokens
			var err error
			if tc.name == "transport" {
				out, err = client.Poll(context.Background(), "echoed-device", 1491056183)
			} else {
				out, err = client.Refresh(context.Background(), "echoed-refresh")
			}
			var failure *DeviceError
			if out != nil || !errors.As(err, &failure) || failure.Code != tc.code || calls != 1 {
				t.Fatalf("expected a single request with failure code %s", tc.code)
			}
			for _, secret := range strings.Fields(secrets) {
				if strings.Contains(err.Error(), secret) || strings.Contains(fmt.Sprintf("%#v", err), secret) {
					t.Fatal("device error exposed a secret")
				}
			}
			if errors.Unwrap(err) != nil {
				t.Fatal("device error exposed its underlying error")
			}
		})
	}
}
