package api

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"testing"

	"cadora/internal/store"
)

func updateServer(t *testing.T, version string) (*Server, []byte) {
	t.Helper()
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")
	dir := t.TempDir()
	os.MkdirAll(filepath.Join(dir, "releases"), 0o755)
	bin := []byte("#!/bin/sh\necho cadora v2\n")
	os.WriteFile(filepath.Join(dir, "releases", "cadora-linux-amd64"), bin, 0o755)
	return &Server{DataDir: dir, Version: version, SpaceBuild: "new"}, bin
}

// The control plane offers its binary to spaces whose space side differs from its own, and only then.
func TestSpaceUpdateOffer(t *testing.T) {
	s, bin := updateServer(t, "v2")
	behind := store.Detected{OS: "linux", Arch: "amd64", Build: "old"}
	u := s.spaceUpdate("v1", behind)
	sum := sha256.Sum256(bin)
	if u == nil || u.Version != "v2" || u.Build != "new" || u.URL != "/download/cadora-linux-amd64" || u.SHA256 != hex.EncodeToString(sum[:]) || u.Size != int64(len(bin)) {
		t.Fatalf("offer = %+v", u)
	}
	current := behind
	current.Build = "new"
	for name, got := range map[string]*store.SpaceUpdate{
		"same space build (server-only change)": s.spaceUpdate("v1", current),
		"same version":                          s.spaceUpdate("v2", behind),
		"space built from source":               s.spaceUpdate("dev", behind),
		"no binary for the platform":            s.spaceUpdate("v1", store.Detected{OS: "darwin", Arch: "arm64"}),
		"server built from source":              (&Server{DataDir: s.DataDir, Version: "dev", SpaceBuild: "new"}).spaceUpdate("v1", behind),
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

// Every kind of version this project publishes: releases, branch images (dev-<commit>), git describe.
func TestSpaceUpdateAcrossVersionKinds(t *testing.T) {
	for _, c := range []struct {
		space, server string
		offer         bool
	}{
		{"dev-aaaa111", "dev-bbbb222", true},
		{"v0.3.0", "dev-bbbb222", true},
		{"dev-aaaa111", "v0.3.0", true},
		{"v0.3.0", "v0.3.0-5-gabc1234", true},
		{"v0.3.0", "v0.3.1", true},
		{"v0.3.1", "v0.3.0", false},
		{"v0.0.10", "v0.0.2", false},
	} {
		s, _ := updateServer(t, c.server)
		if got := s.spaceUpdate(c.space, store.Detected{OS: "linux", Arch: "amd64", Build: "old"}); (got != nil) != c.offer {
			t.Errorf("space %s, server %s: offer = %+v, want %v", c.space, c.server, got, c.offer)
		}
	}
}

// A program from before builds (T-678, T-888: revisions 10 to 13) takes an offer only with a revision
// above its own, so the offer must still carry one.
func TestSpaceUpdateReachesProgramsBeforeBuilds(t *testing.T) {
	s, _ := updateServer(t, "v2")
	for revision := 10; revision <= 13; revision++ {
		u := s.spaceUpdate("v1", store.Detected{OS: "linux", Arch: "amd64", Revision: revision, AutoUpdate: true})
		if u == nil || u.Revision <= revision {
			t.Errorf("revision-%d space: offer = %+v", revision, u)
		}
	}
}
