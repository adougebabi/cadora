package api_test

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/store"
)

func newSpaceCapabilitiesTestServer(t *testing.T, serverVersion, spaceBuild string) (string, string) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "data.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })

	invite, err := st.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	releases := filepath.Join(dir, "releases")
	if err := os.MkdirAll(releases, 0o755); err != nil {
		t.Fatal(err)
	}
	binPath := filepath.Join(releases, "cadora-"+runtime.GOOS+"-"+runtime.GOARCH)
	if err := os.WriteFile(binPath, []byte("test binary"), 0o755); err != nil {
		t.Fatal(err)
	}

	srv := httptest.NewServer((&api.Server{
		Store:      st,
		Events:     events.New(),
		DataDir:    dir,
		Version:    serverVersion,
		SpaceBuild: spaceBuild,
	}).Handler(nil))
	t.Cleanup(srv.Close)

	joinBody := fmt.Sprintf(
		`{"invite":%q,"name":"cap-e2e-space","slots":1,"detected":{"os":%q,"arch":%q,"revision":%d,"build":%q,"features":["auto-update","design-code","investigate","plan-draft","probe","resolve","site-audit","sync"]}}`,
		invite, runtime.GOOS, runtime.GOARCH, store.SpaceRevision, spaceBuild,
	)
	resp, err := http.Post(srv.URL+"/space/v1/join", "application/json", strings.NewReader(joinBody))
	if err != nil {
		t.Fatalf("POST /space/v1/join: %v", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read join response: %v", err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("join status = %d, body = %s", resp.StatusCode, string(raw))
	}
	var joined struct {
		SpaceID string `json:"spaceId"`
		Token   string `json:"token"`
	}
	if err := json.Unmarshal(raw, &joined); err != nil {
		t.Fatalf("unmarshal join response: %v", err)
	}
	if joined.Token == "" {
		t.Fatalf("join returned empty token: %s", string(raw))
	}
	return srv.URL, joined.Token
}

func postSpaceHello(t *testing.T, baseURL, token, version, detectedJSON string) store.HelloReply {
	t.Helper()
	body := fmt.Sprintf(`{"version":%q,"detected":%s}`, version, detectedJSON)
	req, err := http.NewRequest(http.MethodPost, baseURL+"/space/v1/hello", strings.NewReader(body))
	if err != nil {
		t.Fatalf("new hello request: %v", err)
	}
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("POST /space/v1/hello: %v", err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read hello response: %v", err)
	}
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("hello status = %d, body = %s", resp.StatusCode, string(raw))
	}
	var reply store.HelloReply
	if err := json.Unmarshal(raw, &reply); err != nil {
		t.Fatalf("unmarshal hello reply: %v (body = %s)", err, string(raw))
	}
	return reply
}

// cadora: T-934 C1
func TestSpaceCapabilitiesMalformedFeatures(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")

	cases := []struct {
		name     string
		detected string
	}{
		{
			name:     "omitted_features",
			detected: fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
		},
		{
			name:     "null_features",
			detected: fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":null}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
		},
		{
			name:     "invalid_element_type",
			detected: fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":["auto-update",123]}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
		},
	}

	for _, tc := range cases {
		t.Run(tc.name+"/behind_server_version", func(t *testing.T) {
			baseURL, token := newSpaceCapabilitiesTestServer(t, "v0.0.2", "build-v2")
			reply := postSpaceHello(t, baseURL, token, "v0.0.1", tc.detected)
			if reply.Update == nil || reply.Update.Version != "v0.0.2" || reply.Update.Revision != store.SpaceRevision {
				t.Fatalf("%s behind server: update = %+v, want offer for v0.0.2 rev %d", tc.name, reply.Update, store.SpaceRevision)
			}
		})
		t.Run(tc.name+"/equal_server_version", func(t *testing.T) {
			baseURL, token := newSpaceCapabilitiesTestServer(t, "v0.0.2", "build-v2")
			reply := postSpaceHello(t, baseURL, token, "v0.0.2", tc.detected)
			if reply.Update != nil {
				t.Fatalf("%s equal server: update = %+v, want nil", tc.name, reply.Update)
			}
		})
	}
}

// cadora: T-934 C2
func TestSpaceCapabilitiesStateTransition(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")

	validDetected := fmt.Sprintf(
		`{"os":%q,"arch":%q,"revision":%d,"build":"build-v2","features":["auto-update","design-code","investigate","plan-draft","probe","resolve","site-audit","sync"]}`,
		runtime.GOOS, runtime.GOARCH, store.SpaceRevision,
	)

	malformedCases := []struct {
		name     string
		detected string
	}{
		{
			name:     "omitted_features",
			detected: fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
		},
		{
			name:     "null_features",
			detected: fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":null}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
		},
		{
			name:     "invalid_element_type",
			detected: fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":["auto-update",123]}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
		},
	}

	for _, tc := range malformedCases {
		t.Run(tc.name, func(t *testing.T) {
			baseURL, token := newSpaceCapabilitiesTestServer(t, "v0.0.2", "build-v2")

			// 1. 完整合法清单（与服务端同版本）：无更新提议
			r1 := postSpaceHello(t, baseURL, token, "v0.0.2", validDetected)
			if r1.Update != nil {
				t.Fatalf("step 1 (valid): update = %+v, want nil", r1.Update)
			}

			// 2. 异常清单（空间版本落后于服务端）：给出更新提议
			r2 := postSpaceHello(t, baseURL, token, "v0.0.1", tc.detected)
			if r2.Update == nil || r2.Update.Version != "v0.0.2" || r2.Update.Revision != store.SpaceRevision {
				t.Fatalf("step 2 (malformed): update = %+v, want offer for v0.0.2 rev %d", r2.Update, store.SpaceRevision)
			}

			// 3. 重复上报同一份异常清单：行为不变，仍给出更新提议
			r3 := postSpaceHello(t, baseURL, token, "v0.0.1", tc.detected)
			if r3.Update == nil || r3.Update.Version != "v0.0.2" || r3.Update.Revision != store.SpaceRevision {
				t.Fatalf("step 3 (repeat malformed): update = %+v, want offer for v0.0.2 rev %d", r3.Update, store.SpaceRevision)
			}

			// 4. 恢复完整合法清单（与服务端同版本）：更新提议消失
			r4 := postSpaceHello(t, baseURL, token, "v0.0.2", validDetected)
			if r4.Update != nil {
				t.Fatalf("step 4 (restored valid): update = %+v, want nil", r4.Update)
			}
		})
	}
}
