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

// cadora: T-912 C1
func TestSpaceCapabilitiesEdgeCases(t *testing.T) {
	cases := []struct {
		name     string
		detected string
	}{
		{
			name:     "features omitted",
			detected: fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
		},
		{
			name:     "features null",
			detected: fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":null}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
		},
		{
			name:     "features with invalid element",
			detected: fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":["auto-update",17,"sync"]}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			handler, token := newCapabilityTestServer(t)
			reply := postSpaceHello(t, handler, token, tc.detected)
			if reply.Update == nil || reply.Update.Revision != store.SpaceRevision || reply.Update.Version != "v2" {
				t.Fatalf("update offer = %+v, want version v2 revision %d", reply.Update, store.SpaceRevision)
			}
		})
	}
}

// cadora: T-912 C2
func TestSpaceCapabilitiesStateTransition(t *testing.T) {
	handler, token := newCapabilityTestServer(t)

	fullFeatures, err := json.Marshal([]string{
		store.FeatureAutoUpdate,
		store.FeatureDesignCode,
		store.FeatureInvestigate,
		store.FeatureJourney,
		store.FeaturePlan,
		store.FeatureProbe,
		store.FeatureResolve,
		store.FeatureSiteAudit,
		store.FeatureSync,
	})
	if err != nil {
		t.Fatal(err)
	}
	validDetected := fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":%s}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision, fullFeatures)
	abnormalDetected := fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":["auto-update",17,"sync"]}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision)

	// 1. Complete valid capability list: no update offer.
	if reply := postSpaceHello(t, handler, token, validDetected); reply.Update != nil {
		t.Fatalf("step 1 (valid): update offer = %+v, want nil", reply.Update)
	}

	// 2. Abnormal capability list: update offer appears.
	firstAbnormal := postSpaceHello(t, handler, token, abnormalDetected)
	if firstAbnormal.Update == nil || firstAbnormal.Update.Revision != store.SpaceRevision || firstAbnormal.Update.Version != "v2" {
		t.Fatalf("step 2 (abnormal): update offer = %+v, want version v2 revision %d", firstAbnormal.Update, store.SpaceRevision)
	}

	// 3. Repeated identical abnormal capability list: consistent behavior, no state drift.
	secondAbnormal := postSpaceHello(t, handler, token, abnormalDetected)
	if secondAbnormal.Update == nil || *secondAbnormal.Update != *firstAbnormal.Update {
		t.Fatalf("step 3 (repeated abnormal): update offer = %+v, want %+v", secondAbnormal.Update, firstAbnormal.Update)
	}

	// 4. Restored complete valid capability list: update offer disappears.
	if reply := postSpaceHello(t, handler, token, validDetected); reply.Update != nil {
		t.Fatalf("step 4 (restored valid): update offer = %+v, want nil", reply.Update)
	}
}

func newCapabilityTestServer(t *testing.T) (http.Handler, string) {
	t.Helper()
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")

	st, err := store.Open(filepath.Join(t.TempDir(), "data.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })

	invite, err := st.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	_, token, err := st.JoinSpace(invite, "capability-edge-test", 1, nil, store.Detected{})
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	releases := filepath.Join(dir, "releases")
	if err := os.MkdirAll(releases, 0o755); err != nil {
		t.Fatal(err)
	}
	binName := "cadora-" + runtime.GOOS + "-" + runtime.GOARCH
	if err := os.WriteFile(filepath.Join(releases, binName), []byte("#!/bin/sh\necho cadora v2\n"), 0o755); err != nil {
		t.Fatal(err)
	}

	handler := (&api.Server{
		Store:   st,
		Events:  events.New(),
		DataDir: dir,
		Version: "v2",
	}).Handler(nil)
	return handler, token
}

func postSpaceHello(t *testing.T, handler http.Handler, token, detectedJSON string) store.HelloReply {
	t.Helper()
	body := fmt.Sprintf(`{"version":"v1","detected":%s}`, detectedJSON)
	req := httptest.NewRequest(http.MethodPost, "/space/v1/hello", strings.NewReader(body))
	req.Header.Set("Authorization", "Bearer "+token)
	req.Header.Set("Content-Type", "application/json")
	res := httptest.NewRecorder()
	handler.ServeHTTP(res, req)
	if res.Code != http.StatusOK {
		t.Fatalf("POST /space/v1/hello status = %d, body = %s", res.Code, res.Body.String())
	}
	var reply store.HelloReply
	if err := json.Unmarshal(res.Body.Bytes(), &reply); err != nil {
		t.Fatalf("decode HelloReply: %v (body=%s)", err, res.Body.String())
	}
	return reply
}
