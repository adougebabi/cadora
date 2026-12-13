package space

import (
	"context"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"cadora/internal/store"
)

// fakeGH puts a gh on PATH whose "pr merge" fails until the given number of calls and whose
// "pr view" answers with the given JSON.
func fakeGH(t *testing.T, mergeOKAt int, view string) string {
	t.Helper()
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "view.json"), []byte(view), 0o644)
	script := `#!/bin/sh
d="$(dirname "$0")"
if [ "$2" = "merge" ]; then
  n=$(($(cat "$d/count" 2>/dev/null || echo 0) + 1)); echo $n > "$d/count"
  [ "$n" -ge ` + strconv.Itoa(mergeOKAt) + ` ] && exit 0
  echo "X Pull request #1 is not mergeable: the base branch policy prohibits the merge."; exit 1
fi
cat "$d/view.json"
`
	os.WriteFile(filepath.Join(dir, "gh"), []byte(script), 0o755)
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	old := prPoll
	prPoll = 10 * time.Millisecond
	t.Cleanup(func() { prPoll = old })
	return dir
}

func landSpec() store.RunSpec {
	return store.RunSpec{RunID: "R-1", Repo: store.RepoSpec{Target: "main", Branch: "cadora/T-1"}}
}

func TestLandPRWaitsForPendingCI(t *testing.T) {
	fakeGH(t, 3, `{"state":"OPEN","mergeStateStatus":"BLOCKED","statusCheckRollup":[{"name":"Go","status":"IN_PROGRESS","conclusion":""}]}`)
	if r := landPR(context.Background(), t.TempDir(), landSpec(), "42", "abc", newReporter(nil, "R-1", nil), nil); r != nil {
		t.Fatalf("should merge once CI is done, got %+v", r)
	}
}

func TestLandPRFailedCIGoesBackToDev(t *testing.T) {
	fakeGH(t, 99, `{"state":"OPEN","mergeStateStatus":"BLOCKED","statusCheckRollup":[{"name":"Go","status":"COMPLETED","conclusion":"FAILURE","detailsUrl":"https://ci/1"},{"context":"lint","state":"SUCCESS"}]}`)
	r := landPR(context.Background(), t.TempDir(), landSpec(), "42", "abc", newReporter(nil, "R-1", nil), nil)
	if r == nil || r.Outcome != "failed" || len(r.Checks) != 1 || r.Checks[0].Status != "fail" || !strings.Contains(r.Checks[0].Summary, "https://ci/1") {
		t.Fatalf("failed CI must come back as a failed check: %+v", r)
	}
}

func TestLandPRGivesUpWhenOnlyAPersonCanUnblock(t *testing.T) {
	fakeGH(t, 99, `{"state":"OPEN","mergeStateStatus":"BLOCKED","statusCheckRollup":[{"name":"Go","status":"COMPLETED","conclusion":"SUCCESS"}]}`)
	r := landPR(context.Background(), t.TempDir(), landSpec(), "42", "abc", newReporter(nil, "R-1", nil), nil)
	if r == nil || r.Outcome != "failed" || len(r.Checks) != 0 || !strings.Contains(r.Summary, "人工审批") {
		t.Fatalf("got %+v", r)
	}
}

func TestLandPRAlreadyMerged(t *testing.T) {
	fakeGH(t, 99, `{"state":"MERGED","mergeStateStatus":"UNKNOWN","statusCheckRollup":[]}`)
	if r := landPR(context.Background(), t.TempDir(), landSpec(), "42", "abc", newReporter(nil, "R-1", nil), nil); r != nil {
		t.Fatalf("got %+v", r)
	}
}

// The pull request is always squash-merged with a one-line subject and an empty body: one task, one commit.
func TestLandPRAlwaysSquashes(t *testing.T) {
	dir := fakeGH(t, 1, `{}`)
	os.WriteFile(filepath.Join(dir, "gh"), []byte(`#!/bin/sh
d="$(dirname "$0")"
[ "$2" = "merge" ] && { printf '%s|' "$@" > "$d/args"; exit 0; }
cat "$d/view.json"
`), 0o755)
	spec := landSpec()
	spec.TaskID, spec.Title = "T-1", "加一个问候"
	if r := landPR(context.Background(), t.TempDir(), spec, "42", "abc", newReporter(nil, "R-1", nil), nil); r != nil {
		t.Fatalf("got %+v", r)
	}
	args, _ := os.ReadFile(filepath.Join(dir, "args"))
	if got := string(args); got != "pr|merge|42|--squash|--subject|T-1: 加一个问候|--body||" {
		t.Fatalf("gh args: %q", got)
	}
}

// A pull request that fell behind is synced (resync) instead of retried as is; a failed resync stops it.
func TestLandPRSyncsWhenBehind(t *testing.T) {
	fakeGH(t, 2, `{"state":"OPEN","mergeStateStatus":"BEHIND","statusCheckRollup":[]}`)
	syncs := 0
	resync := func() *store.RunResult { syncs++; return nil }
	if r := landPR(context.Background(), t.TempDir(), landSpec(), "42", "abc", newReporter(nil, "R-1", nil), resync); r != nil || syncs != 1 {
		t.Fatalf("got %+v after %d syncs", r, syncs)
	}
	fakeGH(t, 99, `{"state":"OPEN","mergeStateStatus":"BEHIND","statusCheckRollup":[]}`)
	stop := &store.RunResult{Outcome: "failed", Summary: "同步后检查没通过"}
	if r := landPR(context.Background(), t.TempDir(), landSpec(), "42", "abc", newReporter(nil, "R-1", nil), func() *store.RunResult { return stop }); r != stop {
		t.Fatalf("got %+v", r)
	}
}

func TestMergedPRCommit(t *testing.T) {
	fakeGH(t, 1, `{"state":"MERGED","baseRefName":"main","headRefOid":"synced","mergeCommit":{"oid":"squash"}}`)
	for head, want := range map[string]string{"synced": "squash", "different": "", "": ""} {
		if got := mergedPRCommit(context.Background(), t.TempDir(), landSpec(), "42", head); got != want {
			t.Fatalf("head %q: got %q, want %q", head, got, want)
		}
	}
}

func TestIntegratePRTargetAdvances(t *testing.T) {
	for _, mode := range []string{"created", "existing"} {
		t.Run(mode, func(t *testing.T) {
			origin, node := behindRepo(t, "")
			spec := integrateSpec(origin)
			spec.Merge.Mode = "pr"
			t.Setenv("PR_MODE", mode)
			dir := fakeGH(t, 1, "")
			script := `#!/bin/sh
set -eu
case "$2" in
create)
  if [ "$PR_MODE" = existing ]; then
    echo "pull request already exists:" >&2
    echo "  https://github.com/example/repo/pull/42" >&2
    exit 1
  fi
  echo https://github.com/example/repo/pull/42 ;;
merge)
  test "$3" = 42
  squash=$(git commit-tree HEAD^{tree} -p origin/main -m task)
  next=$(git commit-tree HEAD^{tree} -p "$squash" -m concurrent)
  git push -q origin "$next:refs/heads/main" ;;
view)
  test "$3" = 42
  printf '{"state":"MERGED","baseRefName":"main","headRefOid":"%s","mergeCommit":{"oid":"%s"}}' "$(git rev-parse HEAD)" "$(git rev-parse origin/main~1)" ;;
*) exit 1 ;;
esac
`
			if err := os.WriteFile(filepath.Join(dir, "gh"), []byte(script), 0o755); err != nil {
				t.Fatal(err)
			}
			got := node.integrate(context.Background(), spec, newReporter(node, spec.RunID, nil))
			want := gitT(t, origin, "rev-parse", "main~1")
			if !got.Merged || got.AlreadyIncluded || got.MergeSHA != want || got.HeadSHA != want || gitT(t, origin, "log", "-1", "--format=%s") != "concurrent" {
				t.Fatalf("expected PR 42 commit %s, got %+v", want, got)
			}
		})
	}
}
