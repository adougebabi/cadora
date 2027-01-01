package space

import (
	"bytes"
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"syscall"
	"testing"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// t938Check is the go-test check of the project's own recipe, with replacements (old, new, ...) applied to its script.
func t938Check(t *testing.T, replace ...string) model.Check {
	t.Helper()
	raw, err := os.ReadFile("../../.cadora/recipes/verify.yaml")
	if err != nil {
		t.Fatal(err)
	}
	r, err := parseRecipe(raw)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range r.Checks {
		if c.ID != "go-test" {
			continue
		}
		for i := 0; i < len(replace); i += 2 {
			if !strings.Contains(c.Run, replace[i]) {
				t.Fatalf("the go-test check no longer contains %q", replace[i])
			}
			c.Run = strings.ReplaceAll(c.Run, replace[i], replace[i+1])
		}
		return c
	}
	t.Fatal("the recipe has no go-test check")
	return model.Check{}
}

// t938Module writes a module: a and b pass, and files adds to or replaces that.
func t938Module(t *testing.T, files map[string]string) *verifyEnv {
	t.Helper()
	dir := t.TempDir()
	all := map[string]string{
		"go.mod":      "module demo\n\ngo 1.20\n",
		"a/a_test.go": "package a\n\nimport \"testing\"\n\nfunc TestA1(t *testing.T) {}\nfunc TestA2(t *testing.T) {}\nfunc TestA3(t *testing.T) {}\n",
		"b/b_test.go": "package b\n\nimport \"testing\"\n\nfunc TestB(t *testing.T) {}\n",
	}
	for name, body := range files {
		all[name] = body
	}
	for name, body := range all {
		p := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(p), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(p, []byte(body), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return &verifyEnv{work: dir}
}

// Every test runs exactly once although a package is split, and a failure names the package once.
func TestT938GoTestCheckGivesEveryPackageAVerdict(t *testing.T) {
	// One test per group, at most eight groups: the package with ten tests puts the rest in the last one.
	split := []string{"(count + 24) / 25", "count"}
	ran := filepath.Join(t.TempDir(), "ran")
	t.Setenv("T938_RAN", ran)
	many := "package many\n\nimport (\n\t\"os\"\n\t\"testing\"\n)\n\nfunc note(s string) {\n\tf, _ := os.OpenFile(os.Getenv(\"T938_RAN\"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)\n\tf.WriteString(s + \" \")\n\tf.Close()\n}\n"
	for _, n := range []string{"0", "1", "2", "3", "4", "5", "6", "7", "8", "9"} {
		many += "\nfunc TestM" + n + "(t *testing.T) { note(\"M" + n + "\") }\n"
	}
	env := t938Module(t, map[string]string{"many/many_test.go": many})
	res := env.check(context.Background(), t938Check(t, split...), &reporter{})
	if res.Status != "pass" {
		t.Fatalf("expected a pass: %+v", res)
	}
	raw, _ := os.ReadFile(ran)
	got := strings.Fields(string(raw))
	count := map[string]int{}
	for _, m := range got {
		count[m]++
	}
	if want := map[string]int{"M0": 1, "M1": 1, "M2": 1, "M3": 1, "M4": 1, "M5": 1, "M6": 1, "M7": 1, "M8": 1, "M9": 1}; !reflect.DeepEqual(count, want) {
		t.Fatalf("expected every test to run once, got %v", got)
	}

	// Two groups of one package fail, and another package does not compile.
	env = t938Module(t, map[string]string{
		"a/a_test.go": "package a\n\nimport \"testing\"\n\nfunc TestA1(t *testing.T) { t.Fatal(\"no\") }\nfunc TestA2(t *testing.T) { t.Fatal(\"no\") }\nfunc TestA3(t *testing.T) {}\n",
		"b/b_test.go": "package b\n\nimport \"testing\"\n\nfunc TestB1(t *testing.T) { missing() }\nfunc TestB2(t *testing.T) {}\n",
		"fine/f.go":   "package fine\n",
		"bare/b.go":   "package bare\n\nfunc F() { missing() }\n", // no test file, and it does not compile
	})
	res = env.check(context.Background(), t938Check(t, split...), &reporter{})
	if res.Status != "fail" || res.TimedOut {
		t.Fatalf("expected a failure that finished: %+v", res)
	}
	items := map[string]int{}
	for _, it := range res.Items {
		items[it]++
	}
	want := map[string]int{"demo/a TestA1": 1, "demo/a TestA2": 1, "demo/a": 1, "b/b_test.go: undefined: missing": 1, "demo/b [build failed]": 1,
		"bare/b.go: undefined: missing": 1, "demo/bare [build failed]": 1}
	if !reflect.DeepEqual(items, want) {
		t.Fatalf("failed items = %v, want %v\n%s", items, want, res.Output)
	}
	if !strings.Contains(res.Summary, "测试失败的包：demo/a ") || !strings.Contains(res.Summary, "编译失败的包：demo/b、demo/bare。") || strings.Contains(res.Summary, "超时") {
		t.Fatalf("summary = %q", res.Summary)
	}
}

// A package that hangs is named with its time and the running test; the others still get their verdict, the
// check ends by itself, and the same timeout on the target branch is not held against the change.
func TestT938GoTestCheckNamesTheGroupsThatTimeOut(t *testing.T) {
	env := t938Module(t, map[string]string{
		"b/b_test.go": "package b\n\nimport (\n\t\"testing\"\n\t\"time\"\n)\n\nfunc TestFine(t *testing.T) {}\nfunc TestHangs(t *testing.T) { time.Sleep(time.Hour) }\n",
		"d/d_test.go": "package d\n\nimport (\n\t\"testing\"\n\t\"time\"\n)\n\nfunc init() { time.Sleep(time.Hour) }\n\nfunc TestD(t *testing.T) {}\n",
		"c/c_test.go": "package c\n\nimport \"testing\"\n\nfunc TestC(t *testing.T) { t.Fatal(\"no\") }\n",
	})
	c := t938Check(t, `[ "$limit" -le 120 ] || limit=120`, `[ "$limit" -le 8 ] || limit=8`, "timeout -k 2 10 \"$b\"", "timeout -k 2 1 \"$b\"")
	start := time.Now()
	res := env.check(context.Background(), c, &reporter{})
	if res.Status != "fail" || res.TimedOut || time.Since(start) > 3*time.Minute {
		t.Fatalf("expected the check to end by itself with a failure: %+v", res)
	}
	first, _, _ := strings.Cut(res.Summary, "\n")
	for _, want := range []string{"超时的包组：demo/b ", "s（正在跑 TestHangs）", "测试失败的包：demo/c ", "超时的步骤：列出 demo/d 的测试", "、demo/d "} {
		if !strings.Contains(first, want) {
			t.Fatalf("summary %q lacks %q\n%s", first, want, res.Output)
		}
	}
	if strings.Contains(first, "demo/a") || strings.Contains(res.Output, "goroutine ") {
		t.Fatalf("only the groups that failed belong in the report: %s", res.Output)
	}
	if waived, note := compareBaseline(res.Items, res.TimedOut, baselineRun{Items: res.Items}); !waived {
		t.Fatalf("the same result on the target branch was held against the change: %s", note)
	}
	if waived, _ := compareBaseline(res.Items, res.TimedOut, baselineRun{Items: []string{"demo/c TestC", "demo/c"}}); waived {
		t.Fatal("a package that times out only after the change was waived")
	}
}

// Out of time before a group starts: the check still ends, and says which groups did not run.
func TestT938GoTestCheckEndsWithinItsBudget(t *testing.T) {
	env := t938Module(t, nil)
	res := env.check(context.Background(), t938Check(t, "end=$((began + 140))", "end=$began"), &reporter{})
	if res.Status != "fail" || res.TimedOut || !strings.Contains(res.Summary, "demo/a 没轮到") || !strings.Contains(res.Summary, "demo/b 没轮到") {
		t.Fatalf("expected the groups that did not run to be named: %+v", res)
	}
	if c := t938Check(t); c.Timeout != 180 {
		t.Fatalf("the check ends by itself before 150s and is stopped at 180s, not %ds", c.Timeout)
	}
}

// A verification that runs these tests has an api log of its own: an environment started inside does not read it.
func TestT938EnvironmentDoesNotInheritTheOuterAPILog(t *testing.T) {
	t.Setenv(apiLogEnv, "/outer/api.log")
	e := &verifyEnv{work: t.TempDir()}
	if got := envValue(e.environ(context.Background()), apiLogEnv); got != "" {
		t.Fatalf("inherited the outer api log: %q", got)
	}
	e.names, e.ports, e.logs = []string{"api"}, map[string]int{"api": 1}, map[string]string{"api": "/own/api.log"}
	if got := envValue(e.environ(context.Background()), apiLogEnv); got != "/own/api.log" {
		t.Fatalf("api log = %q, want this environment's own", got)
	}
}

// The check uses a Go this machine has, whatever GOTOOLCHAIN it inherits, and never downloads one: a version
// that is missing is named.
func TestT938GoTestCheckNeverDownloadsAToolchain(t *testing.T) {
	t.Setenv("GOTOOLCHAIN", "go1.24") // not a release: using it means a download that fails
	// The only thing wrong is a package with no test file that does not compile: that alone fails the check.
	env := t938Module(t, map[string]string{"bare/b.go": "package bare\n\nfunc F() { missing() }\n"})
	if res := env.check(context.Background(), t938Check(t), &reporter{}); res.Status != "fail" || !strings.HasSuffix(res.Summary, "没通过。编译失败的包：demo/bare。") {
		t.Fatalf("expected the local Go to be used and only demo/bare to fail: %+v", res)
	}
	env = t938Module(t, map[string]string{"go.mod": "module demo\n\ngo 1.99.0\n"})
	res := env.check(context.Background(), t938Check(t), &reporter{})
	if res.Status != "fail" || !strings.Contains(res.Summary, "Go 工具链不可用，不是测试失败。go.mod 要求 Go 1.99.0") || flow.FailureCause(res) != flow.CauseEnv {
		t.Fatalf("expected the missing version to be named, without a download: %+v", res)
	}
}

// Listing the packages blocks (a test file that is a pipe nobody writes to): the step is stopped and named.
func TestT938GoTestCheckSurvivesABlockedListing(t *testing.T) {
	env := t938Module(t, nil)
	if err := syscall.Mkfifo(filepath.Join(env.work, "b", "pipe_test.go"), 0o644); err != nil {
		t.Skip(err)
	}
	res := env.check(context.Background(), t938Check(t, "timeout -k 2 20 go list", "timeout -k 2 1 go list"), &reporter{})
	if res.Status != "fail" || res.TimedOut || !strings.Contains(res.Summary, "超时的步骤：列出 Go 包 ") {
		t.Fatalf("expected the blocked listing to be named: %+v", res)
	}
}

// Stopped from outside (a cancelled run, a limit set elsewhere): the check says so, and names what was running.
func TestT938GoTestCheckReportsBeingStopped(t *testing.T) {
	env := t938Module(t, map[string]string{
		"b/b_test.go": "package b\n\nimport (\n\t\"os\"\n\t\"testing\"\n\t\"time\"\n)\n\nfunc TestHangs(t *testing.T) {\n\tos.WriteFile(os.Getenv(\"T938_RAN\"), nil, 0o644)\n\ttime.Sleep(time.Hour)\n}\n",
	})
	ran := filepath.Join(t.TempDir(), "ran")
	cmd := exec.Command("sh", "-c", t938Check(t).Run)
	cmd.Dir, cmd.Env = env.work, append(os.Environ(), "T938_RAN="+ran)
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	var out bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &out
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	for start := time.Now(); ; time.Sleep(50 * time.Millisecond) {
		if _, err := os.Stat(ran); err == nil || time.Since(start) > time.Minute {
			break
		}
	}
	cmd.Process.Signal(syscall.SIGTERM)
	err := cmd.Wait()
	syscall.Kill(-cmd.Process.Pid, syscall.SIGKILL)
	last := lastLine(out.String())
	if err == nil || !strings.Contains(last, "被外层停止（已跑 ") || !strings.Contains(last, "停在：跑测试") || !strings.Contains(last, "demo/b ") {
		t.Fatalf("err = %v, last line %q\n%s", err, last, out.String())
	}
}

// What this run found stays in the summary when the target branch fails too, next to how it went there.
func TestT938BaselineDoesNotReplaceTheRunsOwnSummary(t *testing.T) {
	f := newPrepareFixture(t)
	f.commit(map[string]string{
		".cadora/recipes/verify.yaml": "checks:\n  - id: groups\n    run: cat out.txt; exit 1\n",
		"out.txt":                     "FAIL\tdemo/old\t3s\n没通过。测试失败的包：demo/old 3s。\n",
	})
	verify := func(id, out string) flow.CheckResult {
		t.Helper()
		f.sh(f.origin, "git checkout -q -B cadora/"+id+" main && printf '"+out+"' > out.txt && echo "+id+" > other && git add -A && git commit -qm "+id+" && git checkout -q main")
		res := f.n.do(context.Background(), store.RunSpec{RunID: "R-" + id, TaskID: id, Kind: "verify",
			Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "cadora/" + id}}, newReporter(f.n, "R-"+id, nil))
		if len(res.Checks) != 1 {
			t.Fatalf("%s: %+v", id, res)
		}
		return res.Checks[0]
	}
	// Twice: the second time from the baseline cache.
	for _, id := range []string{"T-1", "T-2"} {
		c := verify(id, `FAIL\tdemo/old\t3s\nFAIL\tdemo/slow [超时]\n没通过。超时的包组：demo/slow 175s。测试失败的包：demo/old 3s。\n`)
		if c.Status != "fail" || !strings.HasPrefix(c.Summary, "没通过。超时的包组：demo/slow 175s。") ||
			!strings.Contains(c.Summary, "目标分支上也没通过（1 项失败）") || !strings.Contains(c.Summary, "这次新出现的：demo/slow [超时]") {
			t.Fatalf("%s: the run's own result or the comparison is missing: %q", id, c.Summary)
		}
		if !strings.Contains(c.Output, "目标分支上这项检查的结论：没通过。测试失败的包：demo/old 3s。") {
			t.Fatalf("%s: what the target branch said is missing: %q", id, c.Output)
		}
	}
	c := verify("T-3", `FAIL\tdemo/old\t4s\n没通过。测试失败的包：demo/old 4s。\n`)
	if c.Status != "baseline_fail" || !strings.HasPrefix(c.Summary, "没通过。测试失败的包：demo/old 4s。") || !strings.Contains(c.Summary, "这次没有新的失败") {
		t.Fatalf("an old failure: %+v", c)
	}
}

// The suite is split over two checks, which run the same script on complementary packages.
func TestT938GoTestChecksCoverEveryPackageBetweenThem(t *testing.T) {
	raw, err := os.ReadFile("../../.cadora/recipes/verify.yaml")
	if err != nil {
		t.Fatal(err)
	}
	r, err := parseRecipe(raw)
	if err != nil {
		t.Fatal(err)
	}
	byID := map[string]model.Check{}
	for _, c := range r.Checks {
		byID[c.ID] = c
	}
	rest, heavy := byID["go-test"], byID["go-test-heavy"]
	if heavy.Run != strings.Replace(rest.Run, "batch=rest\n", "batch=heavy\n", 1) || heavy.Run == rest.Run ||
		heavy.Timeout != rest.Timeout || !reflect.DeepEqual(heavy.Paths, rest.Paths) {
		t.Fatal("go-test and go-test-heavy must differ in their batch only")
	}
	for _, id := range []string{"go-test", "go-test-heavy"} {
		if !containsStr(r.PreMerge, id) {
			t.Fatalf("%s is not rerun before a merge", id)
		}
	}
	env := t938Module(t, nil)
	pick := func(c model.Check) string {
		c.Run = strings.Replace(c.Run, `heavy="cadora/internal/space"`, `heavy="demo/b"`, 1)
		var log strings.Builder
		cmd := exec.Command("sh", "-c", c.Run)
		cmd.Dir, cmd.Stdout, cmd.Stderr = env.work, &log, &log
		if err := cmd.Run(); err != nil {
			t.Fatalf("%v\n%s", err, log.String())
		}
		return log.String()
	}
	if got := pick(rest); !strings.Contains(got, "demo/a 通过") || strings.Contains(got, "demo/b") {
		t.Fatalf("go-test: %s", got)
	}
	if got := pick(heavy); !strings.Contains(got, "demo/b 通过") || strings.Contains(got, "demo/a") {
		t.Fatalf("go-test-heavy: %s", got)
	}
}
