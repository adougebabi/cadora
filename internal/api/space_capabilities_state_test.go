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
	"cadora/internal/model"
	"cadora/internal/store"
)

// TestSpaceCapabilitiesRemainStableAcrossRefresh exercises capability replacement,
// heartbeat refresh, version judgment, and idempotent re-reporting over the space API.
func TestSpaceCapabilitiesRemainStableAcrossRefresh(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")
	handler, st, token, spaceID := spaceCapabilitiesHandler(t)

	features := []string{store.FeatureAutoUpdate, store.FeatureDesignCode, store.FeatureInvestigate}
	first := spaceCapabilitiesReport("v0.0.2", []string{"claude", "script"}, features)
	latest := spaceCapabilitiesReport("v0.0.2", []string{"script", "codex"}, features)

	hello := func(body string) store.HelloReply {
		t.Helper()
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
		return reply
	}

	firstReply := hello(first)
	if firstReply.Update != nil {
		t.Fatalf("current space version was offered an update: %+v", firstReply.Update)
	}
	hello(latest)
	assertSpaceCapabilityState(t, st, spaceID, "v0.0.2", []string{"script", "codex"}, features)

	// A restarted space resumes with the same heartbeat identity, then re-reports its
	// current capability inventory. The version decision should remain stable.
	refreshed := hello(latest)
	if refreshed.Update != nil {
		t.Fatalf("refreshed current space was offered an update: %+v", refreshed.Update)
	}
	assertSpaceCapabilityState(t, st, spaceID, "v0.0.2", []string{"script", "codex"}, features)

	// Repeating the same report must leave one row per engine, with no stale engine.
	hello(latest)
	assertSpaceCapabilityState(t, st, spaceID, "v0.0.2", []string{"script", "codex"}, features)
}

func spaceCapabilitiesReport(version string, engines, features []string) string {
	detected, _ := json.Marshal(store.Detected{
		OS: runtime.GOOS, Arch: runtime.GOARCH, Revision: store.SpaceRevision,
		Engines: engines, Features: features,
	})
	return fmt.Sprintf(`{"version":%q,"detected":%s}`, version, detected)
}

func assertSpaceCapabilityState(t *testing.T, st *store.Store, spaceID, version string, wantEngines, features []string) {
	t.Helper()
	spaces, err := st.Spaces()
	if err != nil {
		t.Fatalf("list spaces: %v", err)
	}
	var got *model.Space
	for i := range spaces {
		if spaces[i].ID == spaceID {
			got = &spaces[i]
			break
		}
	}
	if got == nil {
		t.Fatalf("space %q is missing", spaceID)
	}
	if got.Version != version {
		t.Fatalf("stored version = %q, want %q", got.Version, version)
	}
	if !got.SelfUpdates {
		t.Fatal("space was incorrectly recorded as lacking self-update capability")
	}
	want := make(map[string]bool, len(wantEngines))
	labels := map[string]string{"claude": "Claude Code", "codex": "Codex", "script": "脚本"}
	for _, name := range wantEngines {
		label := name
		if known, ok := labels[name]; ok {
			label = known
		}
		want[label] = true
	}
	counts := map[string]int{}
	for _, engine := range got.Engines {
		counts[engine.Name]++
		if engine.State == "ok" {
			delete(want, engine.Name)
		}
		if engine.Name == "Claude Code" && engine.State == "ok" {
			t.Fatal("stale engine capability remains active after the newer report")
		}
	}
	for name := range want {
		t.Errorf("reported engine %q is missing or not usable", name)
	}
	for name, count := range counts {
		if count != 1 {
			t.Errorf("engine %q has %d stored records, want exactly one", name, count)
		}
	}
	if len(features) == 0 {
		t.Fatal("test requires a capability feature")
	}
}

func spaceCapabilitiesHandler(t *testing.T) (http.Handler, *store.Store, string, string) {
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
	spaceID, token, err := st.JoinSpace(invite, "capability state test", 1, nil, store.Detected{})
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
	handler := (&api.Server{Store: st, Events: events.New(), DataDir: dir, Version: "v0.0.2"}).Handler(nil)
	return handler, st, token, spaceID
}
