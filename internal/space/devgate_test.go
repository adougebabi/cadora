package space

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/store"
)

// C7: a dev run that leaves a pushed commit passes the completion check and reports success.
func TestDevGatePasses(t *testing.T) {
	f := newPrepareFixture(t)
	res, out, _ := f.run("R-1")
	if res.Outcome != "succeeded" || res.Gate == nil || !res.Gate.Passed || res.Gate.Remedied || !res.Pushed {
		t.Fatalf("%+v %+v\n%s", res, res.Gate, out)
	}
	if got := f.sh(f.origin, "git rev-parse cadora/T-1"); got != res.HeadSHA || res.Gate.RemoteSHA != got || res.Gate.NewCommits != 1 {
		t.Fatalf("origin %s, result %s, gate %+v", got, res.HeadSHA, res.Gate)
	}
	if !strings.Contains(out, "完成前检查通过") {
		t.Fatalf("log:\n%s", out)
	}
}

// C1 + C4: no branch on the origin. The space tries one commit-and-push, checks again, and reports a
// failure with the check's conclusion as the run summary.
func TestDevGateNoBranch(t *testing.T) {
	f := newPrepareFixture(t)
	f.engine = "echo ENGINE-OUTPUT"
	res, out, _ := f.run("R-1")
	g := res.Gate
	if res.Outcome != "failed" || g == nil || g.Passed || !g.Remedied || g.BranchOnRemote || !res.NoBranch {
		t.Fatalf("%+v %+v\n%s", res, g, out)
	}
	if !strings.Contains(res.Summary, "完成前检查没通过") || !strings.Contains(res.Summary, "在远端不存在") || !strings.Contains(res.Summary, "自动补提交并推送过一次") {
		t.Fatalf("summary: %s", res.Summary)
	}
	if !strings.Contains(out, "自动补提交并推送") || !strings.Contains(out, "补推后仍没通过") {
		t.Fatalf("log:\n%s", out)
	}
}

// C2: the branch is on the origin but has nothing of its own over the target.
func TestDevGateNoNewCommit(t *testing.T) {
	f := newPrepareFixture(t)
	f.sh(f.origin, "git branch cadora/T-1 main")
	f.engine = "echo ENGINE-OUTPUT"
	res, out, _ := f.run("R-1")
	g := res.Gate
	if res.Outcome != "failed" || g == nil || g.Passed || !g.BranchOnRemote || g.NewCommits != 0 {
		t.Fatalf("%+v %+v\n%s", res, g, out)
	}
	if !strings.Contains(res.Summary, "相对 main 没有新 commit") || strings.Contains(res.Summary, "远端不存在") {
		t.Fatalf("summary: %s", res.Summary)
	}
}

// C3 + C4: changes left uncommitted fail the check with "commit first"; the automatic repair commits and
// pushes them, and the check passes again.
func TestDevGateDirtyThenRemedied(t *testing.T) {
	f := newPrepareFixture(t)
	res, _, work := f.run("R-1")
	if res.Outcome != "succeeded" {
		t.Fatalf("%+v", res)
	}
	os.WriteFile(filepath.Join(work, "left.txt"), []byte("x\n"), 0o644)
	spec := store.RunSpec{TaskID: "T-1", Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/T-1"}}
	ctx := context.Background()
	g := checkDevGate(ctx, work, spec)
	if g.Passed || g.Dirty != 1 || !strings.Contains(g.Reason(), "未提交的改动，需要先提交") {
		t.Fatalf("dirty gate: %+v", g)
	}
	rep := newReporter(f.n, "R-x", nil)
	if err := remedyPush(ctx, work, spec, rep); err != nil {
		t.Fatal(err)
	}
	if g := checkDevGate(ctx, work, spec); !g.Passed || g.NewCommits != 2 {
		t.Fatalf("after repair: %+v", g)
	}
}

// A rejected push is reported once, never forced: the origin keeps its commit.
func TestDevGatePushRejectedNoForce(t *testing.T) {
	f := newPrepareFixture(t)
	res, _, work := f.run("R-1")
	if res.Outcome != "succeeded" {
		t.Fatalf("%+v", res)
	}
	// Someone else moved the branch on the origin meanwhile.
	f.sh(f.origin, "git checkout -q -b other main && echo other > o && git add o && git commit -qm other && git branch -f cadora/T-1 other && git checkout -q main")
	theirs := f.sh(f.origin, "git rev-parse cadora/T-1")
	f.sh(work, "echo more >> engine-out.txt && git commit -qam more")
	spec := store.RunSpec{TaskID: "T-1", Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/T-1"}}
	ctx := context.Background()
	rep := newReporter(f.n, "R-x", nil)
	if err := remedyPush(ctx, work, spec, rep); err == nil {
		t.Fatal("a non-fast-forward push must be rejected")
	}
	if got := f.sh(f.origin, "git rev-parse cadora/T-1"); got != theirs {
		t.Fatalf("origin was overwritten: %s", got)
	}
	g := checkDevGate(ctx, work, spec)
	if g.Passed || !g.Unpushed || !strings.Contains(g.Reason(), "没推到远端") {
		t.Fatalf("gate: %+v", g)
	}
}

// C6: verify rechecks the branch first; missing, or with nothing of its own, it reports so (to send the
// task back to dev) instead of verifying.
func TestVerifyRechecksBranch(t *testing.T) {
	f := newPrepareFixture(t)
	verify := func(id string) store.RunResult {
		spec := store.RunSpec{RunID: id, TaskID: "T-1", Kind: "verify", Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/T-1"}}
		return f.n.verify(context.Background(), spec, newReporter(f.n, id, nil))
	}
	if r := verify("V-1"); r.Outcome != "failed" || !r.NoBranch || !strings.Contains(r.Summary, "验收前复核") || strings.Contains(r.Summary, "准备验收失败") {
		t.Fatalf("no branch: %+v", r)
	}
	f.sh(f.origin, "git branch cadora/T-1 main")
	if r := verify("V-2"); r.Outcome != "failed" || !r.NoCommits || !strings.Contains(r.Summary, "没有新 commit") {
		t.Fatalf("no commits: %+v", r)
	}
	f.sh(f.origin, "git branch -D cadora/T-1")
	if res, _, _ := f.run("R-1"); res.Outcome != "succeeded" {
		t.Fatalf("dev: %+v", res)
	}
	if r := verify("V-3"); r.NoBranch || r.NoCommits {
		t.Fatalf("with a commit: %+v", r)
	}
}
