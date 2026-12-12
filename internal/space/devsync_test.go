package space

import (
	"context"
	"slices"
	"testing"

	"cadora/internal/store"
)

// A sync merges the latest target into the task branch and pushes it (never forced); a conflict the script
// cannot settle is reported for the dev bot, with the branch left as it was.
func TestSyncBranch(t *testing.T) {
	ctx := context.Background()
	spec := store.RunSpec{RunID: "R-1", TaskID: "T-2", Kind: "sync", Repo: store.RepoSpec{Target: "main", Branch: "cadora/T-2"}}

	origin, node := mqRepo(t, false, false)
	spec.Repo.URL = origin
	got := node.syncBranch(ctx, spec, newReporter(node, spec.RunID, nil))
	if got.Outcome != "succeeded" || got.Commits == 0 || !got.Pushed || !slices.Contains(got.AutoResolved, "routes.txt") {
		t.Fatalf("sync: %+v", got)
	}
	if _, err := git(ctx, t.TempDir(), "--git-dir", origin, "merge-base", "--is-ancestor", "main", "cadora/T-2"); err != nil {
		t.Fatalf("main is not merged into the task branch: %v", err)
	}
	// Synced already: nothing to do.
	spec.RunID = "R-2"
	again := node.syncBranch(ctx, spec, newReporter(node, spec.RunID, nil))
	if again.Outcome != "succeeded" || again.Commits != 0 {
		t.Fatalf("second sync: %+v", again)
	}

	origin, node = mqRepo(t, false, true)
	spec.Repo.URL, spec.RunID = origin, "R-3"
	before := gitT(t, origin, "rev-parse", "cadora/T-2")
	got = node.syncBranch(ctx, spec, newReporter(node, spec.RunID, nil))
	if !got.Conflict || !slices.Equal(got.ConflictFiles, []string{"title.txt"}) {
		t.Fatalf("conflict: %+v", got)
	}
	if after := gitT(t, origin, "rev-parse", "cadora/T-2"); after != before {
		t.Fatal("a conflicting sync must not push")
	}
}

func TestRemoteHead(t *testing.T) {
	out := "abc\trefs/heads/dev\ndef\trefs/heads/dev-old\n"
	if got := remoteHead(out, "dev"); got != "abc" {
		t.Fatalf("got %q", got)
	}
	if got := remoteHead(out, "main"); got != "" {
		t.Fatalf("got %q", got)
	}
}
