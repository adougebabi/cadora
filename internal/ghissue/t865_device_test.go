package ghissue

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"testing/iotest"
)

type t865BrokenBody struct{ io.Reader }

func (t865BrokenBody) Close() error { return nil }

func TestT865DeviceResponseDiagnostics(t *testing.T) {
	const deviceCode = "submitted-device-code"
	for _, tc := range []struct {
		name, body             string
		contentType, requestID string
		location               string
		status                 int
		readError              bool
		want                   []string
		hide                   []string
	}{
		{
			name: "partial read", body: "partial-secret", status: 502, readError: true,
			want: []string{"reason=read_failed", "status=502", "bytes=14"}, hide: []string{"partial-secret", "private read error"},
		},
		{
			name: "oversized", body: strings.Repeat("oversized-secret", 5000), status: 200,
			want: []string{"reason=body_too_large", "bytes=65537"}, hide: []string{"oversized-secret"},
		},
		{
			name: "unexpected status", body: `{"scope":"repo"}`, status: 503,
			want: []string{"reason=unexpected_status", "fields=scope"},
		},
		{
			name: "malformed redirect", status: 302, location: "%invalid-location",
			want: []string{"reason=read_failed", "status=302"}, hide: []string{"invalid-location"},
		},
		{
			name: "wrong field type", body: `{"error":[]}`, status: 200,
			want: []string{"reason=invalid_field_type", "fields=error"},
		},
		{
			name: "wrong root type", body: `[]`, status: 200,
			want: []string{"reason=invalid_field_type"}, hide: []string{"fields="},
		},
		{
			name: "unsupported grant", body: `{"error":"unsupported_grant_type"}`, status: 200,
			want: []string{"reason=oauth_error", "oauth_error=unsupported_grant_type"},
		},
		{
			name: "not found", body: `{"error":"Not Found"}`, status: 404,
			want: []string{"reason=oauth_error", "oauth_error=Not Found", "status=404"},
		},
		{
			name: "unknown code", body: `{"error":"unrecognized-private-value"}`, status: 200,
			want: []string{"reason=oauth_error", "oauth_error=GitHub returned an OAuth error"}, hide: []string{"unrecognized-private-value"},
		},
		{
			name: "malformed headers", body: `{}`, status: 200,
			contentType: "text/hi there", requestID: "injected%id",
			want: []string{"content_type=- ", "request_id=-"}, hide: []string{"hi there", "injected%id"},
		},
		{
			name: "oversized headers", body: `{}`, status: 200,
			contentType: "text/" + strings.Repeat("a", 70), requestID: strings.Repeat("b", 70),
			want: []string{"content_type=- ", "request_id=-"}, hide: []string{strings.Repeat("a", 64), strings.Repeat("b", 64)},
		},
		{
			name: "reflected credentials in headers", body: `{"refresh_token":"private-refresh-value"}`, status: 200,
			contentType: "text/private-refresh-value", requestID: deviceCode,
			want: []string{"content_type=- ", "request_id=-", "fields=refresh_token"}, hide: []string{"private-refresh-value", deviceCode},
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			client := DeviceClient{
				ClientID: "client", BaseURL: "https://github.com/proxy",
				HTTP: &http.Client{Transport: deviceRoundTripper(func(*http.Request) (*http.Response, error) {
					header := make(http.Header)
					header.Set("Content-Type", tc.contentType)
					header.Set("X-GitHub-Request-Id", tc.requestID)
					if tc.location != "" {
						header.Set("Location", tc.location)
					}
					var body io.ReadCloser = io.NopCloser(strings.NewReader(tc.body))
					if tc.readError {
						body = t865BrokenBody{io.MultiReader(body, iotest.ErrReader(errors.New("private read error")))}
					}
					return &http.Response{StatusCode: tc.status, Header: header, Body: body}, nil
				})},
			}
			_, err := client.Poll(context.Background(), deviceCode, 0)
			var de *DeviceError
			if !errors.As(err, &de) || de.Code != DeviceUnreachable {
				t.Fatalf("expected invalid response with retryable code, got %#v", err)
			}
			for _, want := range append(tc.want, "path=/proxy/login/oauth/access_token") {
				if !strings.Contains(de.Raw, want) {
					t.Errorf("diagnostic missing %q: %s", want, de.Raw)
				}
			}
			for _, hide := range tc.hide {
				if strings.Contains(fmt.Sprintf("%#v", err), hide) {
					t.Errorf("error exposed %q", hide)
				}
			}
		})
	}
}
