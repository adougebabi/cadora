package space

import "testing"

func TestCacheFetchConcurrentRefUpdate(t *testing.T) {
	origin := t.TempDir()
	gitT(t, origin, "init", "-q", "-b", "main")
	commitFile(t, origin, "file", "base", "base")
	n := &Node{Dir: t.TempDir()}
	fetch := func() string {
		t.Helper()
		cache, err := n.cache(t.Context(), origin, nil)
		if err != nil {
			t.Fatal(err)
		}
		return cache
	}
	cache := fetch()
	const ref = "refs/remotes/origin/main"
	base := gitT(t, cache, "rev-parse", ref)
	commitFile(t, origin, "file", "middle", "middle")
	fetch()
	middle := gitT(t, cache, "rev-parse", ref)
	gitT(t, cache, "update-ref", ref, base)
	commitFile(t, origin, "file", "latest", "latest")

	// Simulate a sibling worktree's push updating the tracking ref after
	// fetch read its old value but before the new pack arrives.
	t.Setenv("TEST_CACHE", cache)
	t.Setenv("TEST_MIDDLE", middle)
	gitT(t, cache, "config", "remote.origin.uploadpack",
		`git -c 'uploadpack.packObjectsHook=unset GIT_DIR; git -C "$TEST_CACHE" update-ref refs/remotes/origin/main "$TEST_MIDDLE" && exec' upload-pack`)
	fetch()
	if got, want := gitT(t, cache, "rev-parse", ref), gitT(t, origin, "rev-parse", "HEAD"); got != want {
		t.Fatalf("origin/main = %s, want %s", got, want)
	}
}
