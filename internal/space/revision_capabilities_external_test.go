package space_test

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

// cadora: T-895 C1
// cadora: T-895 C2
func TestSpaceRevisionCapabilitiesAbnormalReportsOfferUpdate(t *testing.T) {
	for name, detected := range map[string]string{
		"empty capabilities":         `{"os":"` + runtime.GOOS + `","arch":"` + runtime.GOARCH + `","revision":13,"features":[]}`,
		"missing journey capability": `{"os":"` + runtime.GOOS + `","arch":"` + runtime.GOARCH + `","revision":13,"features":["auto-update","design-code","investigate","plan-draft","probe","resolve","site-audit","sync"]}`,
		"unparseable capabilities":   `{"os":"` + runtime.GOOS + `","arch":"` + runtime.GOARCH + `","revision":13,"features":17}`,
	} {
		t.Run(name, func(t *testing.T) {
			handler, token := capabilityHelloHandler(t)
			var logs bytes.Buffer
			previous := log.Writer()
			log.SetOutput(&logs)
			t.Cleanup(func() { log.SetOutput(previous) })

			body := fmt.Sprintf(`{"version":"v1","detected":%s}`, detected)
			req := httptest.NewRequest(http.MethodPost, "/space/v1/hello", strings.NewReader(body))
			req.Header.Set("Authorization", "Bearer "+token)
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, req)
			if res.Code != http.StatusOK {
				t.Fatalf("hello status = %d, body = %s", res.Code, res.Body.String())
			}
			var reply store.HelloReply
			if err := json.Unmarshal(res.Body.Bytes(), &reply); err != nil {
				t.Fatal(err)
			}
			if reply.Update == nil || reply.Update.Revision != store.SpaceRevision {
				t.Fatalf("update offer = %+v, want revision %d for abnormal report", reply.Update, store.SpaceRevision)
			}
			if name == "unparseable capabilities" && !strings.Contains(logs.String(), "invalid capabilities") {
				t.Fatalf("missing readable capability parse log: %q", logs.String())
			}
		})
	}
}

func capabilityHelloHandler(t *testing.T) (http.Handler, string) {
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
	_, token, err := st.JoinSpace(invite, "revision test", 1, nil, store.Detected{})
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
	handler := (&api.Server{Store: st, Events: events.New(), DataDir: dir, Version: "v2"}).Handler(nil)
	return handler, token
}
