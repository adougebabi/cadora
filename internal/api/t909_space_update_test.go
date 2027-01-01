package api_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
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

// cadora: T-909 C1
// cadora: T-909 C2
func TestSpaceUpdateHigherVersionAndCapabilityMatrix(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")

	reports := []struct {
		name     string
		detected string
	}{
		{
			name:     "empty_capabilities",
			detected: fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":[]}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
		},
		{
			name:     "missing_journey",
			detected: fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":["auto-update","design-code","investigate","plan-draft","probe","resolve","site-audit","sync"]}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
		},
		{
			name:     "invalid_format",
			detected: fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":17}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
		},
	}

	versions := []struct {
		name         string
		spaceVersion string
		wantOffer    bool
	}{
		{name: "LowerVersion", spaceVersion: "v0.0.1", wantOffer: true},
		{name: "EqualVersion", spaceVersion: "v0.0.2", wantOffer: false},
		{name: "HigherVersion", spaceVersion: "v0.0.3", wantOffer: false},
		{name: "HigherMultiDigitVersion", spaceVersion: "v0.0.10", wantOffer: false},
	}

	for _, rep := range reports {
		for _, ver := range versions {
			t.Run(rep.name+"/"+ver.name, func(t *testing.T) {
				handler, token := t909HelloHandler(t, "v0.0.2")
				var logs bytes.Buffer
				prevLog := log.Writer()
				log.SetOutput(&logs)
				t.Cleanup(func() { log.SetOutput(prevLog) })

				body := fmt.Sprintf(`{"version":%q,"detected":%s}`, ver.spaceVersion, rep.detected)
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
				if ver.wantOffer {
					if reply.Update == nil || reply.Update.Version != "v0.0.2" || reply.Update.Revision != store.SpaceRevision {
						t.Fatalf("space %s (%s): update = %+v, want offer for v0.0.2 rev %d", ver.spaceVersion, rep.name, reply.Update, store.SpaceRevision)
					}
				} else if reply.Update != nil {
					t.Fatalf("space %s (%s): update = %+v, want nil when space version >= server v0.0.2", ver.spaceVersion, rep.name, reply.Update)
				}
			})
		}
	}
}

func t909HelloHandler(t *testing.T, serverVersion string) (http.Handler, string) {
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
	_, token, err := st.JoinSpace(invite, "t909 version test", 1, nil, store.Detected{})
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
