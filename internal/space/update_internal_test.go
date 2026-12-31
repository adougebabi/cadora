package space

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"testing"

	"cadora/internal/store"
)

func TestSpaceRevisionMatchesFeatures(t *testing.T) {
	// Keep the revision and the advertised capability names for that revision together.
	want := store.Detected{
		Revision: 13,
		Features: []string{
			"auto-update", "design-code", "investigate", "journey", "plan-draft",
			"probe", "resolve", "site-audit", "sync",
		},
	}
	var got store.Detected
	new(Node).updateStatus(&got)
	if !slices.Equal(slices.Sorted(slices.Values(got.Features)), want.Features) {
		t.Fatalf("space revision %d advertises %q, want %q for revision %d. When features change, increment SpaceRevision by 1 and update the expected revision and feature list together",
			got.Revision, got.Features, want.Features, want.Revision)
	}
	if got.Revision != want.Revision {
		t.Fatalf("SpaceRevision = %d, want %d for %q. Update the expected revision and feature list together",
			got.Revision, want.Revision, want.Features)
	}
}

// cadora: T-895 C1
// cadora: T-895 C2
func TestSpaceRevisionCapabilitiesNormalizeReportedList(t *testing.T) {
	want := []string{
		store.FeatureAutoUpdate, store.FeatureDesignCode, store.FeatureResolve,
		store.FeatureInvestigate, store.FeatureJourney, store.FeatureSync,
		store.FeatureProbe, store.FeaturePlan, store.FeatureSiteAudit,
	}
	for name, reported := range map[string][]string{
		"empty":           {},
		"malformed item":  {"{"},
		"missing journey": {store.FeatureAutoUpdate, store.FeatureDesignCode, store.FeatureResolve},
	} {
		t.Run(name, func(t *testing.T) {
			d := store.Detected{Features: reported, Revision: 12}
			new(Node).updateStatus(&d)
			if d.Revision != 13 {
				t.Fatalf("reported revision = %d, want 13", d.Revision)
			}
			if !slices.Equal(slices.Sorted(slices.Values(d.Features)), slices.Sorted(slices.Values(want))) {
				t.Fatalf("reported capabilities = %q, want current capabilities %q", d.Features, want)
			}
		})
	}
}

func script(version string) []byte { return []byte("#!/bin/sh\necho cadora " + version + "\n") }

func sum(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

func updateNode(t *testing.T, serve []byte) (*Node, string) {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/download/cadora-test" {
			http.NotFound(w, r)
			return
		}
		w.Write(serve)
	}))
	t.Cleanup(srv.Close)
	exe := filepath.Join(t.TempDir(), "cadora")
	if err := os.WriteFile(exe, script("v1"), 0o755); err != nil {
		t.Fatal(err)
	}
	return &Node{Cfg: &Config{Server: srv.URL}, Version: "v1", Executable: exe, Log: log.New(io.Discard, "", 0)}, exe
}

func offer(b []byte, version string) *store.SpaceUpdate {
	return &store.SpaceUpdate{Version: version, Revision: store.SpaceRevision + 1, URL: "/download/cadora-test", SHA256: sum(b), Size: int64(len(b))}
}

// An offered update waits until no worker has a run, then replaces the program and asks for a restart.
func TestSelfUpdate(t *testing.T) {
	bin := script("v2")
	n, exe := updateNode(t, bin)
	if !n.startRun() {
		t.Fatal("no update waiting: a worker may take a run")
	}
	n.planUpdate(offer(bin, "v2"))
	if n.startRun() {
		t.Fatal("an update is waiting: no new run may start")
	}
	if err := n.tryUpdate(context.Background()); err != nil {
		t.Fatalf("a run is still going, so nothing should happen yet: %v", err)
	}
	var d store.Detected
	n.updateStatus(&d)
	if d.Updating != "v2" || !d.AutoUpdate || d.Revision != store.SpaceRevision || !d.HasFeature(store.FeatureAutoUpdate) || !d.HasFeature(store.FeatureDesignCode) {
		t.Fatalf("status while waiting: %+v", d)
	}
	n.endRun()
	if err := n.tryUpdate(context.Background()); !errors.Is(err, ErrRestart) {
		t.Fatalf("tryUpdate = %v, want ErrRestart", err)
	}
	if got, _ := os.ReadFile(exe); string(got) != string(bin) {
		t.Fatalf("program not replaced: %q", got)
	}
	if left, _ := filepath.Glob(filepath.Join(filepath.Dir(exe), ".cadora.update.*")); len(left) > 0 {
		t.Fatalf("download left behind: %v", left)
	}
	if !n.startRun() {
		t.Fatal("after the update, runs may start again")
	}
}

// A bad download keeps the old program, says why, and that version is not tried again for a while.
func TestSelfUpdateRefusesBadBinaries(t *testing.T) {
	for name, tc := range map[string]struct {
		serve []byte
		offer *store.SpaceUpdate
	}{
		"checksum":      {script("v2"), &store.SpaceUpdate{Version: "v2", Revision: store.SpaceRevision + 1, URL: "/download/cadora-test", SHA256: sum([]byte("other"))}},
		"wrong version": {script("v3"), offer(script("v3"), "v2")},
		"not found":     {script("v2"), &store.SpaceUpdate{Version: "v2", Revision: store.SpaceRevision + 1, URL: "/download/missing"}},
	} {
		t.Run(name, func(t *testing.T) {
			n, exe := updateNode(t, tc.serve)
			n.planUpdate(tc.offer)
			if err := n.tryUpdate(context.Background()); err != nil {
				t.Fatalf("tryUpdate = %v", err)
			}
			if got, _ := os.ReadFile(exe); string(got) != string(script("v1")) {
				t.Fatalf("program changed: %q", got)
			}
			var d store.Detected
			n.updateStatus(&d)
			if d.UpdateError == "" || d.Updating != "" {
				t.Fatalf("status after failure: %+v", d)
			}
			n.planUpdate(tc.offer)
			if !n.startRun() {
				t.Fatal("a version that just failed must not block runs again")
			}
		})
	}
}

// Offers that are not newer on the space side, or with auto-update off, are ignored.
func TestSelfUpdateIgnoresOffers(t *testing.T) {
	bin := script("v2")
	n, _ := updateNode(t, bin)
	same := offer(bin, "v2")
	same.Revision = store.SpaceRevision
	n.planUpdate(same)
	if !n.startRun() {
		t.Fatal("same space revision: no update")
	}
	n.endRun()
	n.NoAutoUpdate = true
	n.planUpdate(offer(bin, "v2"))
	if !n.startRun() {
		t.Fatal("auto-update off: no update")
	}
}
