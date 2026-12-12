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
	if r := landPR(context.Background(), t.TempDir(), landSpec(), "abc", new([]string), newReporter(nil, "R-1", nil)); r != nil {
		t.Fatalf("should merge once CI is done, got %+v", r)
	}
}

func TestLandPRFailedCIGoesBackToDev(t *testing.T) {
	fakeGH(t, 99, `{"state":"OPEN","mergeStateStatus":"BLOCKED","statusCheckRollup":[{"name":"Go","status":"COMPLETED","conclusion":"FAILURE","detailsUrl":"https://ci/1"},{"context":"lint","state":"SUCCESS"}]}`)
	r := landPR(context.Background(), t.TempDir(), landSpec(), "abc", new([]string), newReporter(nil, "R-1", nil))
	if r == nil || r.Outcome != "failed" || len(r.Checks) != 1 || r.Checks[0].Status != "fail" || !strings.Contains(r.Checks[0].Summary, "https://ci/1") {
		t.Fatalf("failed CI must come back as a failed check: %+v", r)
	}
}

func TestLandPRGivesUpWhenOnlyAPersonCanUnblock(t *testing.T) {
	fakeGH(t, 99, `{"state":"OPEN","mergeStateStatus":"BLOCKED","statusCheckRollup":[{"name":"Go","status":"COMPLETED","conclusion":"SUCCESS"}]}`)
	r := landPR(context.Background(), t.TempDir(), landSpec(), "abc", new([]string), newReporter(nil, "R-1", nil))
	if r == nil || r.Outcome != "failed" || len(r.Checks) != 0 || !strings.Contains(r.Summary, "人工审批") {
		t.Fatalf("got %+v", r)
	}
}

func TestLandPRAlreadyMerged(t *testing.T) {
	fakeGH(t, 99, `{"state":"MERGED","mergeStateStatus":"UNKNOWN","statusCheckRollup":[]}`)
	if r := landPR(context.Background(), t.TempDir(), landSpec(), "abc", new([]string), newReporter(nil, "R-1", nil)); r != nil {
		t.Fatalf("got %+v", r)
	}
}

// A CLEAN pull request that GitHub still refuses to rebase (merge commits in the branch) lands by squash.
func TestLandPRFallsBackToSquash(t *testing.T) {
	dir := fakeGH(t, 99, `{"state":"OPEN","mergeStateStatus":"CLEAN","statusCheckRollup":[{"name":"Go","status":"COMPLETED","conclusion":"SUCCESS"}]}`)
	// gh pr merge <branch> <method>
	os.WriteFile(filepath.Join(dir, "gh"), []byte(`#!/bin/sh
d="$(dirname "$0")"
if [ "$2" = "merge" ]; then
  echo "$4" >> "$d/methods"
  [ "$4" = "--squash" ] && exit 0
  echo "X Pull request #1 is not mergeable: the base branch policy prohibits the merge."; exit 1
fi
cat "$d/view.json"
`), 0o755)
	if r := landPR(context.Background(), t.TempDir(), landSpec(), "abc", new([]string), newReporter(nil, "R-1", nil)); r != nil {
		t.Fatalf("should land by squash, got %+v", r)
	}
	methods, _ := os.ReadFile(filepath.Join(dir, "methods"))
	if got := strings.Fields(string(methods)); len(got) != 2 || got[0] != "--rebase" || got[1] != "--squash" {
		t.Fatalf("methods tried: %q", got)
	}
}
