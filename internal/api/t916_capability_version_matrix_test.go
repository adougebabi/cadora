package api_test

import (
	"encoding/json"
	"fmt"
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

// cadora: T-917 C1
// cadora: T-917 C2
func TestCapabilityVersionMatrix(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")

	// Keep the feature inventory complete while reporting a stale protocol revision.
	// This makes the test exercise the version comparison even on pre-fix code,
	// where a current revision and feature set would suppress every offer.
	detected := fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":["auto-update","design-code","investigate","journey","plan-draft","probe","resolve","site-audit","sync"]}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision-1)
	versions := []struct {
		name         string
		spaceVersion string
		wantUpdate   bool
	}{
		{name: "LowerVersion", spaceVersion: "v0.0.1", wantUpdate: true},
		{name: "EqualVersion", spaceVersion: "v0.0.2+matrix", wantUpdate: false},
		{name: "HigherVersion", spaceVersion: "v0.0.3", wantUpdate: false},
	}

	for _, version := range versions {
		t.Run(version.name, func(t *testing.T) {
			handler, token := t916HelloHandler(t, "v0.0.2")
			body := fmt.Sprintf(`{"version":%q,"detected":%s}`, version.spaceVersion, detected)
			req := httptest.NewRequest(http.MethodPost, "/space/v1/hello", strings.NewReader(body))
			req.Header.Set("Authorization", "Bearer "+token)
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, req)

			if res.Code != http.StatusOK {
				t.Fatalf("hello status = %d, body = %s", res.Code, res.Body.String())
			}
			var reply store.HelloReply
			if err := json.Unmarshal(res.Body.Bytes(), &reply); err != nil {
				t.Fatalf("unmarshal hello reply: %v", err)
			}
			if version.wantUpdate {
				if reply.Update == nil || reply.Update.Version != "v0.0.2" || reply.Update.Revision != store.SpaceRevision {
					t.Fatalf("space version %s: update = %+v, want downloadable update information", version.spaceVersion, reply.Update)
				}
			} else if reply.Update != nil {
				t.Fatalf("space version %s: update = %+v, want no update package", version.spaceVersion, reply.Update)
			}
		})
	}
}

func t916HelloHandler(t *testing.T, serverVersion string) (http.Handler, string) {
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
	_, token, err := st.JoinSpace(invite, "t916 version matrix test", 1, nil, store.Detected{})
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	releases := filepath.Join(dir, "releases")
	if err := os.MkdirAll(releases, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(releases, "cadora-"+runtime.GOOS+"-"+runtime.GOARCH), []byte("test binary"), 0o755); err != nil {
		t.Fatal(err)
	}
	return (&api.Server{Store: st, Events: events.New(), DataDir: dir, Version: serverVersion}).Handler(nil), token
}
