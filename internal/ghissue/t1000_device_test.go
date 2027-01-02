package ghissue

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// cadora: T-1000 C1 C2 C4
func TestT1000DeviceExchangeDiagnostics(t *testing.T) {
	const secret = "private-client-secret"
	const code = "private-device-code"
	const token = "private-access-token"
	const sample = "<!DOCTYPE html><html><head><title>"
	for _, tc := range []struct {
		name, body, mediaType, server string
		wantRaw, wantMessage          string
	}{
		{
			"large gateway page", sample + "Request blocked</title>" +
				fmt.Sprintf("client_secret=%s device_code=%s access_token=%s", secret, code, token) +
				strings.Repeat("x", 65536),
			"text/html; charset=utf-8", "gateway", "source_hint=egress body_prefix=", "疑似被出网代理或网关拦截",
		},
		{
			"GitHub server error", sample + "Internal Server Error</title>",
			"text/html", "GitHub.com", "source_hint=github body_prefix=", "GitHub 授权服务返回了服务器错误",
		},
		{
			"unknown origin", sample + strings.Repeat("x", 200) + "Request blocked",
			"text/html", "", "source_hint=unknown body_prefix=", "来源不明的非 JSON 页面",
		},
		{
			"standard JSON error", `{"error":"invalid_grant"}`,
			"application/json", "GitHub.com", "reason=oauth_error", "未收到有效的 GitHub 授权响应，请稍后重试",
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Accept") != "application/json" || r.FormValue("client_id") != "client" ||
					r.FormValue("device_code") != code || r.FormValue("grant_type") != "urn:ietf:params:oauth:grant-type:device_code" {
					t.Error("incorrect device token request")
				}
				w.Header().Set("Content-Type", tc.mediaType)
				w.Header().Set("Server", tc.server)
				w.Header().Set("X-GitHub-Request-Id", "AB12:CD34:EF56:ABCD:1234")
				w.WriteHeader(http.StatusInternalServerError)
				fmt.Fprint(w, tc.body)
			}))
			defer srv.Close()
			client := DeviceClient{BaseURL: srv.URL, ClientID: "client"}
			_, err := client.Poll(context.Background(), code, 0)
			var de *DeviceError
			if !errors.As(err, &de) || de.Code != DeviceUnreachable || !strings.Contains(de.Message, tc.wantMessage) ||
				!strings.Contains(de.Raw, tc.wantRaw) || !strings.Contains(de.Raw, "status=500 content_type="+strings.Split(tc.mediaType, ";")[0]) {
				t.Fatalf("unexpected diagnostic: %#v", err)
			}
			if tc.name == "large gateway page" && (!strings.Contains(de.Raw, "bytes=65537") ||
				!strings.Contains(de.Raw, "Request blocked") || !strings.Contains(de.Raw, "[redacted]")) {
				t.Fatal("gateway diagnostic lost the bounded page sample")
			}
			if tc.name == "standard JSON error" && strings.Contains(de.Raw, "body_prefix=") {
				t.Fatal("JSON error should keep its existing diagnostic")
			}
			for _, value := range []string{secret, code, token} {
				if strings.Contains(de.Raw+de.Message, value) {
					t.Fatal("device diagnostic exposed a credential")
				}
			}
		})
	}
}
