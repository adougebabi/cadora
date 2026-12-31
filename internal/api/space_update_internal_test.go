package api

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"

	"cadora/internal/store"
)

// The control plane offers its binary to spaces whose space-side revision is behind, and only then.
func TestSpaceUpdateOffer(t *testing.T) {
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "releases"), 0o755)
	bin := []byte("#!/bin/sh\necho cadora v2\n")
	os.WriteFile(filepath.Join(dir, "releases", "cadora-linux-amd64"), bin, 0o755)
	s := &Server{DataDir: dir, Version: "v2"}
	behind := store.Detected{OS: "linux", Arch: "amd64", Revision: store.SpaceRevision - 1}

	u := s.spaceUpdate("v1", behind)
	sum := sha256.Sum256(bin)
	if u == nil || u.Version != "v2" || u.Revision != store.SpaceRevision || u.URL != "/download/cadora-linux-amd64" || u.SHA256 != hex.EncodeToString(sum[:]) || u.Size != int64(len(bin)) {
		t.Fatalf("offer = %+v", u)
	}
	current := behind
	current.Revision = store.SpaceRevision
	current.Features = []string{
		store.FeatureAutoUpdate, store.FeatureDesignCode, store.FeatureInvestigate, store.FeatureJourney,
		store.FeaturePlan, store.FeatureProbe, store.FeatureResolve, store.FeatureSiteAudit, store.FeatureSync,
	}
	for name, got := range map[string]*store.SpaceUpdate{
		"same space revision (server-only change)": s.spaceUpdate("v1", current),
		"same version":               s.spaceUpdate("v2", behind),
		"space built from source":    s.spaceUpdate("dev", behind),
		"no binary for the platform": s.spaceUpdate("v1", store.Detected{OS: "darwin", Arch: "arm64"}),
		"server built from source":   (&Server{DataDir: dir, Version: "dev"}).spaceUpdate("v1", behind),
	} {
		if got != nil {
			t.Errorf("%s: offered %+v", name, got)
		}
	}
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "off")
	if got := s.spaceUpdate("v1", behind); got != nil {
		t.Errorf("turned off: offered %+v", got)
	}
}

// T-678 C1: a revision-10 space that runs plans but lacks plan-draft is offered the revision-11 binary.
func TestSpaceUpdateOffersPlanDraftToRevision10(t *testing.T) {
	if store.SpaceRevision < 11 {
		t.Fatalf("SpaceRevision = %d, want at least 11 so revision-10 spaces get plan-draft", store.SpaceRevision)
	}
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "releases"), 0o755)
	bin := []byte("#!/bin/sh\necho cadora v2\n")
	os.WriteFile(filepath.Join(dir, "releases", "cadora-linux-amd64"), bin, 0o755)
	s := &Server{DataDir: dir, Version: "v2"}
	old := store.Detected{OS: "linux", Arch: "amd64", Revision: 10, AutoUpdate: true,
		Features: []string{store.FeatureAutoUpdate, store.FeatureDesignCode, "plan"}}
	u := s.spaceUpdate("v1", old)
	if u == nil || u.Revision != store.SpaceRevision || u.URL != "/download/cadora-linux-amd64" {
		t.Fatalf("revision-10 space not offered the update: %+v", u)
	}
}

// T-888 C1: a revision-12 space that lacks journey must be offered the build that adds it.
func TestSpaceUpdateOffersJourneyToRevision12(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")
	dir := t.TempDir()
	releases := filepath.Join(dir, "releases")
	if err := os.Mkdir(releases, 0o755); err != nil {
		t.Fatal(err)
	}
	const binary = "cadora-linux-amd64"
	if err := os.WriteFile(filepath.Join(releases, binary), []byte("#!/bin/sh\necho cadora v2\n"), 0o755); err != nil {
		t.Fatal(err)
	}
	s := &Server{DataDir: dir, Version: "v2"}
	old := store.Detected{OS: "linux", Arch: "amd64", Revision: 12, AutoUpdate: true,
		Features: []string{store.FeatureAutoUpdate, store.FeatureDesignCode, store.FeatureResolve, store.FeatureInvestigate,
			store.FeatureSync, store.FeatureProbe, store.FeaturePlan, store.FeatureSiteAudit}}
	u := s.spaceUpdate("v1", old)
	if u == nil || u.Revision < 13 || u.Revision != store.SpaceRevision || u.Version != s.Version || u.URL != "/download/"+binary {
		t.Fatalf("revision-12 space offer = %+v, want the revision-13 or later build with journey", u)
	}
}
