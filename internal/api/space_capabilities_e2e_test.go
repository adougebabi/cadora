package api_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

type capabilityE2EEnv struct {
	t          *testing.T
	baseURL    string
	client     *http.Client
	store      *store.Store
	spaceID    string
	spaceToken string
}

func newCapabilityE2EEnv(t *testing.T, serverVersion, spaceBuild string) *capabilityE2EEnv {
	t.Helper()
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")

	st, err := store.Open(filepath.Join(t.TempDir(), "data.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })

	dataDir := t.TempDir()
	releases := filepath.Join(dataDir, "releases")
	if err := os.MkdirAll(releases, 0o755); err != nil {
		t.Fatal(err)
	}
	binPath := filepath.Join(releases, "cadora-"+runtime.GOOS+"-"+runtime.GOARCH)
	if err := os.WriteFile(binPath, []byte("test-space-binary"), 0o755); err != nil {
		t.Fatal(err)
	}

	invite, err := st.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}

	hub := events.New()
	st.OnChange = hub.Publish
	srv := httptest.NewServer((&api.Server{
		Store:      st,
		Events:     hub,
		DataDir:    dataDir,
		Version:    serverVersion,
		SpaceBuild: spaceBuild,
	}).Handler(nil))
	t.Cleanup(srv.Close)

	env := &capabilityE2EEnv{
		t:       t,
		baseURL: srv.URL,
		client:  srv.Client(),
		store:   st,
	}

	joinBody := fmt.Sprintf(
		`{"invite":%q,"name":"cap-e2e-space","slots":1,"detected":{"os":%q,"arch":%q,"engines":["claude","script"]}}`,
		invite, runtime.GOOS, runtime.GOARCH,
	)
	status, raw := env.postJSON("/space/v1/join", "", joinBody)
	if status != http.StatusOK {
		t.Fatalf("POST /space/v1/join status = %d, body = %s", status, raw)
	}
	var joined struct {
		SpaceID string `json:"spaceId"`
		Token   string `json:"token"`
	}
	if err := json.Unmarshal(raw, &joined); err != nil {
		t.Fatalf("decode join response: %v", err)
	}
	env.spaceID = joined.SpaceID
	env.spaceToken = joined.Token
	return env
}

func (e *capabilityE2EEnv) postJSON(path, token, body string) (int, []byte) {
	e.t.Helper()
	req, err := http.NewRequest(http.MethodPost, e.baseURL+path, strings.NewReader(body))
	if err != nil {
		e.t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	res, err := e.client.Do(req)
	if err != nil {
		e.t.Fatalf("POST %s: %v", path, err)
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(res.Body)
	if err != nil {
		e.t.Fatalf("read POST %s body: %v", path, err)
	}
	return res.StatusCode, raw
}

func (e *capabilityE2EEnv) postHello(body string) (int, store.HelloReply, []byte) {
	e.t.Helper()
	status, raw := e.postJSON("/space/v1/hello", e.spaceToken, body)
	var reply store.HelloReply
	if status == http.StatusOK {
		if err := json.Unmarshal(raw, &reply); err != nil {
			e.t.Fatalf("unmarshal hello reply: %v (body=%s)", err, raw)
		}
	}
	return status, reply, raw
}

func (e *capabilityE2EEnv) postNext() (int, *store.RunSpec, []byte) {
	e.t.Helper()
	status, raw := e.postJSON("/space/v1/next", e.spaceToken, "")
	if status != http.StatusOK {
		return status, nil, raw
	}
	var spec store.RunSpec
	if err := json.Unmarshal(raw, &spec); err != nil {
		e.t.Fatalf("unmarshal next spec: %v (body=%s)", err, raw)
	}
	return status, &spec, raw
}

// cadora: T-933 C1
func TestSpaceCapabilitiesEmptyManifestE2E(t *testing.T) {
	cases := []struct {
		name         string
		spaceVersion string
		build        string
		featuresJSON string
		wantOffer    bool
	}{
		{
			name:         "empty_array_behind_version_offers_update",
			spaceVersion: "v0.0.1",
			build:        "old-build",
			featuresJSON: `"features":[]`,
			wantOffer:    true,
		},
		{
			name:         "null_features_behind_version_offers_update",
			spaceVersion: "v0.0.1",
			build:        "old-build",
			featuresJSON: `"features":null`,
			wantOffer:    true,
		},
		{
			name:         "omitted_features_behind_version_offers_update",
			spaceVersion: "v0.0.1",
			build:        "old-build",
			featuresJSON: ``,
			wantOffer:    true,
		},
		{
			name:         "empty_array_equal_version_diff_build_no_offer",
			spaceVersion: "v0.0.2",
			build:        "old-build",
			featuresJSON: `"features":[]`,
			wantOffer:    false,
		},
		{
			name:         "empty_array_higher_version_diff_build_no_offer",
			spaceVersion: "v0.0.3",
			build:        "old-build",
			featuresJSON: `"features":[]`,
			wantOffer:    false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			env := newCapabilityE2EEnv(t, "v0.0.2", "new-build")
			extra := ""
			if tc.featuresJSON != "" {
				extra = "," + tc.featuresJSON
			}
			body := fmt.Sprintf(
				`{"version":%q,"detected":{"os":%q,"arch":%q,"build":%q,"revision":%d%s}}`,
				tc.spaceVersion, runtime.GOOS, runtime.GOARCH, tc.build, store.SpaceRevision, extra,
			)
			status, reply, raw := env.postHello(body)
			if status != http.StatusOK {
				t.Fatalf("hello status = %d, body = %s", status, raw)
			}
			if tc.wantOffer {
				if reply.Update == nil || reply.Update.Version != "v0.0.2" || reply.Update.Revision != store.SpaceRevision || reply.Update.URL == "" {
					t.Fatalf("empty capabilities with behind version %s: update = %+v, want offer for v0.0.2", tc.spaceVersion, reply.Update)
				}
			} else if reply.Update != nil {
				t.Fatalf("empty capabilities with matching version %s: update = %+v, want nil", tc.spaceVersion, reply.Update)
			}
		})
	}
}

// cadora: T-933 C2
func TestSpaceCapabilitiesMalformedManifestE2E(t *testing.T) {
	cases := []struct {
		name            string
		detectedJSON    string
		wantOffer       bool
		wantLogSnippets []string
	}{
		{
			name:         "features_number_logs_parse_reason_and_offers_update",
			detectedJSON: fmt.Sprintf(`{"os":%q,"arch":%q,"build":"old-build","revision":%d,"features":17}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
			wantOffer:    true,
			wantLogSnippets: []string{
				"reported invalid capabilities:",
				"decode features:",
				"cannot unmarshal number",
				"treating it as outdated",
			},
		},
		{
			name:         "features_string_logs_parse_reason_and_offers_update",
			detectedJSON: fmt.Sprintf(`{"os":%q,"arch":%q,"build":"old-build","revision":%d,"features":"not-an-array"}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
			wantOffer:    true,
			wantLogSnippets: []string{
				"reported invalid capabilities:",
				"decode features:",
				"cannot unmarshal string",
				"treating it as outdated",
			},
		},
		{
			name:         "features_object_logs_parse_reason_and_offers_update",
			detectedJSON: fmt.Sprintf(`{"os":%q,"arch":%q,"build":"old-build","revision":%d,"features":{"bad":true}}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision),
			wantOffer:    true,
			wantLogSnippets: []string{
				"reported invalid capabilities:",
				"decode features:",
				"cannot unmarshal object",
				"treating it as outdated",
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			env := newCapabilityE2EEnv(t, "v0.0.2", "new-build")

			var logs bytes.Buffer
			prevLog := log.Writer()
			log.SetOutput(&logs)
			t.Cleanup(func() { log.SetOutput(prevLog) })

			body := fmt.Sprintf(`{"version":"v0.0.1","detected":%s}`, tc.detectedJSON)
			status, reply, raw := env.postHello(body)
			if status != http.StatusOK {
				t.Fatalf("hello status = %d, body = %s", status, raw)
			}
			if tc.wantOffer {
				if reply.Update == nil || reply.Update.Version != "v0.0.2" || reply.Update.Revision != store.SpaceRevision {
					t.Fatalf("malformed capabilities: update = %+v, want offer for v0.0.2 rev %d", reply.Update, store.SpaceRevision)
				}
			}

			var matchedLine string
			for _, line := range strings.Split(logs.String(), "\n") {
				if strings.Contains(line, env.spaceID) && strings.Contains(line, "reported invalid capabilities:") {
					matchedLine = line
					break
				}
			}
			if matchedLine == "" {
				t.Fatalf("expected invalid capabilities log line for space %s, got logs:\n%s", env.spaceID, logs.String())
			}
			for _, want := range tc.wantLogSnippets {
				if !strings.Contains(matchedLine, want) {
					t.Fatalf("log line %q missing specific parse detail %q", matchedLine, want)
				}
			}
		})
	}
}

// cadora: T-933 C3
func TestSpaceCapabilitiesMissingJourneyE2E(t *testing.T) {
	defer func(d time.Duration) { api.NextPoll = d }(api.NextPoll)
	api.NextPoll = 50 * time.Millisecond

	env := newCapabilityE2EEnv(t, "v0.0.2", "new-build")
	if _, err := env.store.CreateProject("demo", "Demo", "file:///tmp/demo.git", "dev"); err != nil {
		t.Fatal(err)
	}
	if err := env.store.AssignSpace("demo", env.spaceID); err != nil {
		t.Fatal(err)
	}
	claude := "claude"
	if _, err := env.store.UpdateBot("demo-verify-1", store.BotPatch{Engine: &claude}); err != nil {
		t.Fatal(err)
	}

	withoutJourney := fmt.Sprintf(
		`{"version":"v0.0.2","detected":{"os":%q,"arch":%q,"build":"new-build","revision":%d,"engines":["claude","script"],"features":["auto-update","design-code","investigate","plan-draft","probe","resolve","site-audit","sync"]}}`,
		runtime.GOOS, runtime.GOARCH, store.SpaceRevision,
	)
	status, reply, raw := env.postHello(withoutJourney)
	if status != http.StatusOK {
		t.Fatalf("hello without journey status = %d, body = %s", status, raw)
	}
	if reply.Update != nil {
		t.Fatalf("hello without journey at matching version: update = %+v, want nil", reply.Update)
	}

	// Create a feature task with a journey and land the dev task so the journey investigate task is queued.
	// This also verifies the space without journey still runs regular dev/verify/integrate work.
	made, err := env.store.CreateTasks("demo", "连接功能", []store.NewTask{{
		Title:    "授权接口",
		Bot:      "demo-dev-1",
		Criteria: []model.Criterion{{Text: "当请求时，应返回结果"}},
		Journey:  &model.Journey{Text: "点连接 → 看到已连接"},
	}})
	if err != nil {
		t.Fatal(err)
	}
	status, devSpec, raw := env.postNext()
	if status != http.StatusOK || devSpec == nil || devSpec.Kind != "dev" {
		t.Fatalf("expected dev task, got status=%d spec=%+v body=%s", status, devSpec, raw)
	}
	if err := env.store.FinishRun(env.spaceID, devSpec.RunID, store.RunResult{
		Outcome: "succeeded", Summary: "done", Commits: 1, FilesChanged: 1, HeadSHA: "abc123",
	}); err != nil {
		t.Fatal(err)
	}
	status, verSpec, raw := env.postNext()
	if status != http.StatusOK || verSpec == nil || verSpec.Kind != "verify" {
		t.Fatalf("expected verify task, got status=%d spec=%+v body=%s", status, verSpec, raw)
	}
	if err := env.store.FinishRun(env.spaceID, verSpec.RunID, store.RunResult{
		Outcome: "succeeded",
		Checks:  []flow.CheckResult{{ID: "ai-C1", Status: "pass", Criteria: []string{"C1"}, AI: true}},
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := env.store.TaskAction(devSpec.TaskID, "merge"); err != nil {
		t.Fatal(err)
	}
	status, intSpec, raw := env.postNext()
	if status != http.StatusOK || intSpec == nil || intSpec.Kind != "integrate" {
		t.Fatalf("expected integrate task, got status=%d spec=%+v body=%s", status, intSpec, raw)
	}
	if err := env.store.FinishRun(env.spaceID, intSpec.RunID, store.RunResult{
		Outcome: "succeeded", Merged: true, MergeSHA: "def456",
	}); err != nil {
		t.Fatal(err)
	}

	var walkID string
	tasks, err := env.store.Tasks("demo")
	if err != nil {
		t.Fatal(err)
	}
	for _, task := range tasks {
		if task.ParentID == made[0].ParentID && task.Kind == "investigate" {
			walkID = task.ID
			break
		}
	}
	if walkID == "" {
		t.Fatal("expected journey investigate task to be created after landing")
	}

	// Space without journey must not receive the journey task via /space/v1/next.
	status, spec, raw := env.postNext()
	if status != http.StatusNoContent || spec != nil {
		t.Fatalf("space without journey should get 204 for journey task, got status=%d spec=%+v body=%s", status, spec, raw)
	}

	// Once the space reports journey capability via /space/v1/hello, /space/v1/next dispatches the journey task.
	withJourney := fmt.Sprintf(
		`{"version":"v0.0.2","detected":{"os":%q,"arch":%q,"build":"new-build","revision":%d,"engines":["claude","script"],"features":["auto-update","design-code","investigate","journey","plan-draft","probe","resolve","site-audit","sync"]}}`,
		runtime.GOOS, runtime.GOARCH, store.SpaceRevision,
	)
	status, _, raw = env.postHello(withJourney)
	if status != http.StatusOK {
		t.Fatalf("hello with journey status = %d, body = %s", status, raw)
	}
	status, spec, raw = env.postNext()
	if status != http.StatusOK || spec == nil || spec.TaskID != walkID || spec.Kind != "investigate" {
		t.Fatalf("space with journey should take journey task %s, got status=%d spec=%+v body=%s", walkID, status, spec, raw)
	}
}
