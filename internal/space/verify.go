package space

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"gopkg.in/yaml.v3"

	"cadora/internal/brand"
	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/onboard"
	"cadora/internal/processes"
	"cadora/internal/store"
)

// Recipe is a project's verification recipe (<repo>/.cadora/recipes/verify.yaml), read from the target branch.
//
//	setup: ["npm ci", "npm run build"]
//	services:
//	  - name: app
//	    start: npm run preview -- --port {{port}}
//	    health: /                   # path on this service, or a full URL
//	                                # each service has its own port: {{port}} is the first one's, {{port:<name>}}
//	                                # any one's; commands also get $PORT_<NAME> and $BASE_URL_<NAME>
//	    timeout: 60                 # seconds to become healthy
//	checks:                         # general regression checks (task checks carry the acceptance criteria)
//	  - id: unit
//	    run: npm test
//	  - id: api
//	    http: { url: /api/health, status: 200, json_has: [ok] }
//	pre_merge: [unit, api]          # rerun before merging when the target branch moved
//	forbidden_paths:                # task outputs that never go into the repository (default: [artifacts/];
//	  - artifacts/                  # [] turns the guard off). Ignored for the agent, refused by the merge check.
//	  - docs/screenshots/
type Recipe struct {
	Setup    []string      `yaml:"setup"`
	Services []Service     `yaml:"services"`
	Checks   []model.Check `yaml:"checks"`
	PreMerge []string      `yaml:"pre_merge"`
	// SelfCheck names the recipe checks a dev run also runs before it hands over (selfcheck.go).
	SelfCheck []string `yaml:"self_check"`
	// ScreenshotReady maps a design preview path to the selector that must be visible before capture.
	ScreenshotReady map[string]string `yaml:"screenshot_ready"`
	// ForbiddenPaths: nil (not set) means defaultForbiddenPaths, an empty list none. See outputs.go.
	ForbiddenPaths []string `yaml:"forbidden_paths"`
	// Audit configures the daily site audit (siteaudit.go); nil: no site audit for this project.
	Audit *AuditConfig `yaml:"audit"`
	// Regression says which files are regression tests and how to run them (regression.go).
	Regression []RegressionRunner `yaml:"regression"`
	raw        []byte
}

// AuditConfig: which pages the daily site audit opens, on which service, and which parts of a page are
// compared with the reference page (page name → selector), e.g. the page header.
type AuditConfig struct {
	// Regression is the command that runs the whole regression suite on the preview (the verification runs
	// only what a change affects); RegressionTimeout in seconds (default 1800).
	Regression        string            `yaml:"regression"`
	RegressionTimeout int               `yaml:"regression_timeout"`
	Service           string            `yaml:"service"`
	Pages             []ScreenshotSpec  `yaml:"pages"`
	Reference         string            `yaml:"reference"`
	Parts             map[string]string `yaml:"parts"`
}

type Service struct {
	Name    string `yaml:"name"`
	Start   string `yaml:"start"`
	Log     string `yaml:"log"`
	Health  string `yaml:"health"`
	Timeout int    `yaml:"timeout"`
	// Site is the directory (relative to the repository) where the start command leaves a static build of
	// the app, e.g. web/dist. A code-mode design uploads it, so the person can click through the design.
	Site string `yaml:"site"`
	// Set per round (Recipe.forChecks): optional, its failure does not fail the round; skip, not started.
	optional, skip bool
}

type ScreenshotSpec struct {
	Name          string `yaml:"name"`
	Path          string `yaml:"path"`
	Viewports     []int  `yaml:"viewports"`
	ReadySelector string `yaml:"-"`
}

// loadRecipe reads the recipe from the target branch, never from the task branch: the dev agent must not be
// able to change the checks its own work is judged by. ok=false when the project has none.
func loadRecipe(ctx context.Context, work, target string) (*Recipe, bool, error) {
	out, err := git(ctx, work, "show", "origin/"+target+":"+flow.RecipePath)
	if err != nil {
		if strings.Contains(out, "does not exist") || strings.Contains(out, "exists on disk, but not in") {
			return nil, false, nil
		}
		return nil, false, err
	}
	r, err := parseRecipe([]byte(out))
	return r, true, err
}

// branchRecipe is the task branch's own recipe when the task changes it; ok=false when it does not. It is
// used only where the target branch's recipe cannot be: malformed, its environment does not start, or the
// check the task changes does not finish. (With
// none there, the task's own checks run without services: T-797.) Otherwise the task that repairs the recipe is judged by the broken one and can never land.
func branchRecipe(ctx context.Context, work, target string) (r *Recipe, ok bool, err error) {
	if strings.TrimSpace(gitOr(ctx, work, "diff", "--name-only", "--diff-filter=d", "origin/"+target+"...HEAD", "--", flow.RecipePath)) == "" {
		return nil, false, nil
	}
	out, err := git(ctx, work, "show", "HEAD:"+flow.RecipePath)
	if err != nil {
		return nil, false, err
	}
	r, err = parseRecipe([]byte(out))
	return r, true, err
}

// changedCheck is the task branch's version of a check of the target's recipe; ok=false when the task leaves
// that check alone.
func changedCheck(c model.Check, target, own *Recipe) (model.Check, bool) {
	same := func(x model.Check) bool { return x.ID == c.ID }
	i, j := slices.IndexFunc(target.Checks, same), slices.IndexFunc(own.Checks, same)
	if i < 0 || j < 0 || reflect.DeepEqual(target.Checks[i], own.Checks[j]) {
		return c, false
	}
	return own.Checks[j], true
}

// startedBy is r with the setup, services and regression runners of own: the target's checks stay, since
// a task must not loosen what it is judged by.
func (r *Recipe) startedBy(own *Recipe) *Recipe {
	out := *r
	out.Setup, out.Services, out.Regression = own.Setup, own.Services, own.Regression
	out.raw = append(append([]byte{}, r.raw...), own.raw...)
	return &out
}

func parseRecipe(raw []byte) (*Recipe, error) {
	var r Recipe
	if err := yaml.Unmarshal(raw, &r); err != nil {
		return nil, fmt.Errorf("验收配方格式不对：%v", err)
	}
	r.raw = raw
	for i, c := range r.Checks {
		if c.ID == "" {
			r.Checks[i].ID = fmt.Sprintf("check-%d", i+1)
		}
		if strings.TrimSpace(c.Run) == "" && (c.HTTP == nil || c.HTTP.URL == "") {
			return nil, fmt.Errorf("验收配方里的检查 %s 既没有 run 也没有 http", r.Checks[i].ID)
		}
		// Recipe checks are project-wide; acceptance criteria belong to tasks.
		r.Checks[i].Criteria = nil
	}
	for i, sv := range r.Services {
		if strings.TrimSpace(sv.Start) == "" {
			return nil, fmt.Errorf("验收配方里的服务 %d 没有 start 命令", i+1)
		}
		if sv.Name == "" {
			r.Services[i].Name = fmt.Sprintf("service-%d", i+1)
		}
	}
	return &r, nil
}

// previewService returns the service named "preview" if present, otherwise the first service with a start command.
func previewService(r *Recipe) (Service, bool) {
	if r == nil {
		return Service{}, false
	}
	for _, sv := range r.Services {
		if sv.Name == "preview" && strings.TrimSpace(sv.Start) != "" {
			return sv, true
		}
	}
	for _, sv := range r.Services {
		if strings.TrimSpace(sv.Start) != "" {
			return sv, true
		}
	}
	return Service{}, false
}

// ---------- environment: setup + services ----------

type serviceProc struct {
	process *processes.Process
	done    chan struct{}
}

type verifyEnv struct {
	work    string
	port    int // the first service's port: {{port}}, $PORT, $BASE_URL
	baseURL string
	// ports: every service has a port of its own ({{port:<name>}}, $PORT_<NAME>, $BASE_URL_<NAME>), so a
	// recipe can run, say, a mock-data preview and the real backend side by side.
	ports    map[string]int
	names    []string // service names in recipe order
	logs     map[string]string
	procs    []*serviceProc
	held     []int // ports whose cache directory must stay until stop (verifycache.go)
	extraEnv []string
	// changed: the files the change touches, for checks that run only what it affects
	// (CADORA_CHANGED_FILES, one per line; web/e2e/run-regression.mjs --changed). nil: not known.
	changed []string
	times   prepTimes
	// down: services this round goes on without (leaveOut), and the results that say so.
	down    map[string]bool
	skipped []flow.CheckResult
}

func freePort() int {
	l, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return 0
	}
	defer l.Close()
	return l.Addr().(*net.TCPAddr).Port
}

func (e *verifyEnv) expand(s string) string {
	for name, p := range e.ports {
		s = strings.ReplaceAll(s, "{{port:"+name+"}}", strconv.Itoa(p))
	}
	return strings.ReplaceAll(s, "{{port}}", strconv.Itoa(e.port))
}

// envName turns a service name into an environment variable suffix: "api" → "API", "web-ui" → "WEB_UI".
func envName(name string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(name) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	return b.String()
}

// serviceVars are the addresses of the recipe's services, for commands and the AI verify bot.
func (e *verifyEnv) serviceVars() map[string]string {
	vars := map[string]string{}
	if len(e.names) == 0 || !e.down[e.names[0]] {
		vars["PORT"], vars["BASE_URL"] = strconv.Itoa(e.port), e.baseURL
	}
	for _, name := range e.names {
		if e.down[name] {
			continue
		}
		p := strconv.Itoa(e.ports[name])
		vars["PORT_"+envName(name)] = p
		vars["BASE_URL_"+envName(name)] = "http://127.0.0.1:" + p
		if name == "api" && e.logs[name] != "" {
			vars["CADORA_API_LOG"] = e.logs[name]
		}
	}
	return vars
}

func absoluteHTTPURL(s string) bool {
	return strings.HasPrefix(s, "http://") || strings.HasPrefix(s, "https://")
}

func (e *verifyEnv) url(pathOrURL string) string {
	u := e.expand(pathOrURL)
	if absoluteHTTPURL(u) {
		return u
	}
	if !strings.HasPrefix(u, "/") {
		u = "/" + u
	}
	return e.baseURL + u
}

func (e *verifyEnv) environ(ctx context.Context) []string {
	env := append(dependencyEnviron(ctx), "CI=1")
	// This value describes the current verification run, so never inherit a stale
	// list from the process that launched the server or test suite.
	withoutChanged := env[:0]
	for _, value := range env {
		if !strings.HasPrefix(value, ChangedFilesEnv+"=") {
			withoutChanged = append(withoutChanged, value)
		}
	}
	env = withoutChanged
	env = append(env, e.extraEnv...)
	for k, v := range e.serviceVars() {
		env = append(env, k+"="+v)
	}
	if e.changed != nil {
		env = append(env, ChangedFilesEnv+"="+strings.Join(e.changed, "\n"))
	}
	return env
}

// ChangedFilesEnv tells a check which files the change touches (2026-12-28: "改了什么回归什么" — the
// regression suite runs the tests the change affects; the whole suite runs in the daily audit).
const ChangedFilesEnv = "CADORA_CHANGED_FILES"

// start runs setup commands and starts services. A failure comes back as a check result.
func startEnv(ctx context.Context, work string, r *Recipe, rep *reporter, extraEnv ...string) (*verifyEnv, *flow.CheckResult) {
	e := &verifyEnv{work: work, port: freePort(), ports: map[string]int{}, logs: map[string]string{}, extraEnv: extraEnv}
	e.baseURL = "http://127.0.0.1:" + strconv.Itoa(e.port)
	for i, sv := range r.Services {
		p := e.port
		if i > 0 {
			p = freePort()
		}
		heldPorts.hold(p)
		e.held = append(e.held, p)
		e.ports[sv.Name] = p
		e.names = append(e.names, sv.Name)
		if sv.Log != "" {
			e.logs[sv.Name] = e.expand(sv.Log)
		}
	}
	var pending []string // the steps after setup, for its failure message
	for _, sv := range r.Services {
		if sv.Site != "" && !sv.skip {
			pending = []string{stepBuild}
		}
	}
	if len(r.Services) > 0 {
		pending = append(pending, stepReady)
	}
	for i, cmd := range r.Setup {
		e.times.setup()
		rep.activity("准备：" + shortCmd(cmd))
		ok, tail, err := e.shell(ctx, cmd, 15*time.Minute, rep)
		e.times.done()
		if err != nil || !ok {
			last, all := e.times.report(pending...)
			return e, &flow.CheckResult{ID: fmt.Sprintf("setup-%d", i+1), Status: "error", Cause: flow.CauseEnv, Summary: fmt.Sprintf("环境问题，准备步骤失败：%s，停在%s（%s）", shortCmd(cmd), last, all), Output: firstNonEmptyStr(tail, errString(err)),
				Command: e.expand(cmd), FirstError: usefulError(firstNonEmptyStr(tail, errString(err)))}
		}
	}
	for _, sv := range r.Services {
		if sv.skip {
			e.leaveOut(sv, "没有启动服务 "+sv.Name, rep)
			continue
		}
		broken := e.startService(ctx, sv, rep)
		if broken == nil {
			continue
		}
		if !sv.optional || ctx.Err() != nil {
			return e, broken
		}
		e.leaveOut(sv, broken.Summary, rep)
	}
	if _, all := e.times.report(); all != "" {
		rep.log("准备耗时：" + all)
	}
	return e, nil
}

// startService starts one service and waits until it is healthy. A failure says which step it was in.
func (e *verifyEnv) startService(ctx context.Context, sv Service, rep *reporter) *flow.CheckResult {
	rep.activity("启动服务 " + sv.Name)
	e.times.start(sv.Name)
	defer e.times.done()
	start := e.expand(sv.Start)
	logPath := e.logs[sv.Name]
	if sv.Log != "" {
		logPath = e.expand(sv.Log)
		if e.logs == nil {
			e.logs = map[string]string{}
		}
		e.logs[sv.Name] = logPath
	}
	if logPath != "" {
		start = "mkdir -p " + strconv.Quote(filepath.Dir(logPath)) + " && (" + start + ") 2>&1 | tee " + strconv.Quote(logPath)
	}
	cmd := exec.Command("sh", "-c", start)
	cmd.Dir = e.work
	cmd.Env = e.environ(ctx)
	cmd.WaitDelay = 2 * time.Second
	out := &lineTail{max: 40, rep: rep, line: func(l string) { e.times.line(sv.Name, l) }}
	cmd.Stdout, cmd.Stderr = out, out
	process, err := processes.Start(ctx, cmd)
	if err != nil {
		return &flow.CheckResult{ID: "service-" + sv.Name, Status: "error", Summary: e.stuck("服务 " + sv.Name + " 启动失败"), Output: err.Error(), Command: start, FirstError: err.Error()}
	}
	proc := &serviceProc{process: process, done: make(chan struct{})}
	go func() {
		_ = process.Wait()
		close(proc.done)
	}()
	e.procs = append(e.procs, proc)
	timeout := time.Duration(sv.Timeout) * time.Second
	if timeout <= 0 {
		timeout = 60 * time.Second
	}
	healthURL := e.healthURL(sv)
	if ok, exited := waitHealthy(ctx, healthURL, timeout, proc.done); !ok {
		out.flush()
		summary := fmt.Sprintf("服务 %s 在 %v 内没有就绪", sv.Name, timeout)
		if exited {
			summary = fmt.Sprintf("服务 %s 启动后提前退出", sv.Name)
		}
		return &flow.CheckResult{ID: "service-" + sv.Name, Status: "error", Summary: e.stuck(summary), Output: out.String(), Command: start, FirstError: out.usefulError()}
	}
	rep.log(fmt.Sprintf("服务 %s 就绪：http://127.0.0.1:%d", sv.Name, e.ports[sv.Name]))
	return nil
}

// stuck adds to a service's failure the step it was in and how long each step took.
func (e *verifyEnv) stuck(what string) string {
	last, all := e.times.report(stepReady)
	return fmt.Sprintf("%s，停在%s（%s）", what, last, all)
}

func (e *verifyEnv) healthURL(sv Service) string {
	health := e.expand(firstNonEmptyStr(sv.Health, "/"))
	if absoluteHTTPURL(health) {
		return health
	}
	return fmt.Sprintf("http://127.0.0.1:%d/%s", e.ports[sv.Name], strings.TrimPrefix(health, "/"))
}

func waitHealthy(ctx context.Context, url string, timeout time.Duration, exited <-chan struct{}) (ok, earlyExit bool) {
	deadline := time.Now().Add(timeout)
	client := &http.Client{Timeout: 3 * time.Second}
	probe := func() bool {
		res, err := client.Get(url)
		if err != nil {
			return false
		}
		res.Body.Close()
		return res.StatusCode < 500
	}
	for time.Now().Before(deadline) && ctx.Err() == nil {
		if probe() {
			return true, false
		}
		select {
		case <-exited:
			return probe(), true
		case <-ctx.Done():
			return false, false
		case <-time.After(300 * time.Millisecond):
		}
	}
	return false, false
}

func (e *verifyEnv) stop() {
	var wg sync.WaitGroup
	for _, p := range e.procs {
		wg.Go(func() { p.process.Stop("service-stop"); <-p.done })
	}
	wg.Wait()
	e.procs = nil
	for _, p := range e.held {
		heldPorts.release(p)
	}
	e.held = nil
}

// shell runs one command in its own process group, with a timeout, keeping the output's tail.
func (e *verifyEnv) shell(ctx context.Context, command string, timeout time.Duration, rep *reporter) (ok bool, tail string, err error) {
	r, err := e.run(ctx, command, timeout, rep)
	return err == nil && !r.timedOut && r.exit == 0, r.tail, err
}

// run is shell with everything known about how the command ended; a timeout is noted in the tail.
func (e *verifyEnv) run(ctx context.Context, command string, timeout time.Duration, rep *reporter) (shellResult, error) {
	r, err := runShell(ctx, e.work, e.expand(command), e.environ(ctx), timeout, rep)
	if err == nil && r.timedOut {
		r.tail += fmt.Sprintf("\n（超过 %v %s）", timeout, flow.TimedOutMark)
	}
	return r, err
}

type shellResult struct {
	tail     string // last lines of output
	exit     int    // exit code (-1 when killed by a signal)
	timedOut bool
	items    []string // what failed, as the output names it (failures.go)
}

// runShell runs one command with sh -c in dir, in its own process group, killed after timeout. Every output
// line goes to the run log. err is only for a command that could not start or a canceled run.
func runShell(parent context.Context, dir, command string, env []string, timeout time.Duration, rep *reporter) (shellResult, error) {
	ctx, cancel := context.WithTimeout(parent, timeout)
	defer cancel()
	cmd := exec.Command("sh", "-c", command)
	cmd.Dir = dir
	cmd.Env = env
	cmd.WaitDelay = 2 * time.Second
	var failed failureItems
	out := &lineTail{max: 40, rep: rep, line: failed.line}
	cmd.Stdout, cmd.Stderr = out, out
	process, err := processes.Start(ctx, cmd)
	if err != nil {
		return shellResult{exit: -1}, err
	}
	done := make(chan error, 1)
	go func() { done <- process.Wait() }()
	select {
	case werr := <-done:
		out.flush()
		if werr != nil && !errors.Is(werr, exec.ErrWaitDelay) {
			var ee *exec.ExitError
			if errors.As(werr, &ee) {
				return shellResult{tail: out.String(), exit: ee.ExitCode(), items: failed.list()}, nil
			}
			return shellResult{tail: out.String(), exit: -1}, werr
		}
		return shellResult{tail: out.String()}, nil
	case <-ctx.Done():
		process.Stop("command-" + ctx.Err().Error())
		<-done
		out.flush()
		if parent.Err() == nil {
			return shellResult{tail: out.String(), exit: -1, timedOut: true}, nil
		}
		return shellResult{tail: out.String(), exit: -1}, parent.Err()
	}
}

// ---------- checks ----------

// Only retain numeric summaries from successful checks, never a raw log line.
var unitCount = regexp.MustCompile(`(?i)\b([0-9]+) (?:tests? )?passed\b`)
var coveragePercent = regexp.MustCompile(`(?i)coverage:?\s*([0-9]+(?:\.[0-9]+)?%)`)

func checkMetric(id, tail string) string {
	switch strings.ToLower(id) {
	case "unit", "unit-test", "unit-tests":
		if m := unitCount.FindStringSubmatch(tail); m != nil {
			return m[1] + " 项"
		}
	case "coverage", "test-coverage":
		if m := coveragePercent.FindStringSubmatch(tail); m != nil {
			return m[1]
		}
	}
	return ""
}

func checkProgressLabel(c model.Check) string {
	if len(c.Criteria) > 0 {
		prefix := strings.Join(c.Criteria, "、")
		if c.ID != "" {
			return fmt.Sprintf("检查 %s（%s）", prefix, c.ID)
		}
		return "检查 " + prefix
	}
	if c.ID != "" {
		return "检查 " + c.ID
	}
	if c.HTTP != nil && c.HTTP.URL != "" {
		return "请求 " + c.HTTP.URL
	}
	if strings.TrimSpace(c.Run) != "" {
		return "运行 " + shortCmd(c.Run)
	}
	return "运行验收检查"
}

func (e *verifyEnv) check(ctx context.Context, c model.Check, rep *reporter) flow.CheckResult {
	start := time.Now()
	res := e.checkOnce(ctx, c, rep)
	res.Ms = time.Since(start).Milliseconds()
	return res
}

func (e *verifyEnv) checkOnce(ctx context.Context, c model.Check, rep *reporter) flow.CheckResult {
	rep.activity(checkProgressLabel(c))
	res := flow.CheckResult{ID: c.ID, Status: "pass", Criteria: c.Criteria}
	timeout := time.Duration(c.Timeout) * time.Second
	if timeout <= 0 {
		timeout = 10 * time.Minute
	}
	if c.HTTP != nil && c.HTTP.URL != "" {
		if len(e.names) == 0 && (strings.Contains(c.HTTP.URL, "{{port") || !absoluteHTTPURL(c.HTTP.URL)) {
			res.Status, res.Summary = "fail", "目标分支的验收配方没有预览服务，无法执行 HTTP 检查："+c.HTTP.URL
		} else if msg := e.httpCheck(ctx, *c.HTTP, timeout); msg != "" {
			res.Status, res.Summary, res.Output = "fail", msg, msg
		}
	} else {
		r, err := e.run(ctx, c.Run, timeout, rep)
		switch {
		case err != nil:
			res.Status, res.Summary, res.Output = "error", err.Error(), r.tail
		case r.timedOut || r.exit != 0:
			res.Status, res.Summary, res.Output = "fail", lastLine(r.tail), r.tail
			res.TimedOut, res.Items = r.timedOut, r.items
		default:
			res.Summary = checkMetric(c.ID, r.tail)
		}
	}
	if res.Status == "fail" || res.Status == "error" {
		// This run's own service only: when verification runs inside another one (the suite as a check), the
		// process environment already carries the outer API's log.
		if excerpt := apiLogExcerpt(e.serviceVars()["CADORA_API_LOG"]); excerpt != "" {
			const heading = "API 服务进程日志关键行：\n"
			res.Summary += "\n" + heading + excerpt
			res.Output += "\n" + heading + excerpt
		}
	}
	rep.log(fmt.Sprintf("检查 %s：%s", c.ID, res.Status))
	return res
}

// apiLogExcerpt returns relevant lines from the API process log for failed checks.
func apiLogExcerpt(path string) string {
	if path == "" {
		return ""
	}
	raw, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	var lines []string
	for _, line := range strings.Split(string(raw), "\n") {
		lower := strings.ToLower(line)
		if strings.Contains(lower, "capabilit") || strings.Contains(line, "能力清单") || strings.Contains(lower, "classification") || strings.Contains(line, "错误分类") {
			lines = append(lines, line)
		}
	}
	if len(lines) > 40 {
		lines = lines[len(lines)-40:]
	}
	return strings.Join(lines, "\n")
}

func (e *verifyEnv) httpCheck(ctx context.Context, h model.HTTPCheck, timeout time.Duration) string {
	ctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	method := strings.ToUpper(firstNonEmptyStr(h.Method, "GET"))
	var body io.Reader
	if h.Body != "" {
		body = strings.NewReader(e.expand(h.Body))
	}
	req, err := http.NewRequestWithContext(ctx, method, e.url(h.URL), body)
	if err != nil {
		return "请求写法不对：" + err.Error()
	}
	if h.Body != "" {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return fmt.Sprintf("%s %s 请求失败：%v", method, h.URL, err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	want := h.Status
	if want == 0 {
		want = 200
	}
	if res.StatusCode != want {
		return fmt.Sprintf("%s %s 返回 %d，应为 %d", method, h.URL, res.StatusCode, want)
	}
	for _, s := range h.Has {
		if !bytes.Contains(raw, []byte(s)) {
			return fmt.Sprintf("%s %s 的返回里没有「%s」", method, h.URL, s)
		}
	}
	if len(h.JSONHas) > 0 {
		var obj map[string]any
		if err := json.Unmarshal(raw, &obj); err != nil {
			return fmt.Sprintf("%s %s 返回的不是 JSON 对象", method, h.URL)
		}
		for _, k := range h.JSONHas {
			if _, ok := obj[k]; !ok {
				return fmt.Sprintf("%s %s 的 JSON 缺少字段 %s", method, h.URL, k)
			}
		}
	}
	return ""
}

// ---------- screenshots ----------

// playwright returns the command that runs the Playwright CLI: <PREFIX>PLAYWRIGHT if set, else npx.
func playwright() []string {
	if p := os.Getenv(brand.EnvPrefix + "PLAYWRIGHT"); p != "" {
		return strings.Fields(p)
	}
	return []string{"npx", "-y", "playwright@1.58.0"}
}

const screenshotReadyTimeoutMS = 5000

func (n *Node) screenshots(ctx context.Context, e *verifyEnv, runID string, specs []ScreenshotSpec, rep *reporter) ([]model.Screenshot, []string) {
	var out []model.Screenshot
	var failures []string
	dir, err := os.MkdirTemp(filepath.Join(n.Dir, "space"), "shots-")
	if err != nil {
		msg := fmt.Sprintf("创建截图目录失败：%v", err)
		rep.log(msg)
		return nil, []string{msg}
	}
	defer os.RemoveAll(dir)
	for _, sp := range specs {
		vps := sp.Viewports
		if len(vps) == 0 {
			vps = []int{375}
		}
		for _, w := range vps {
			name := fmt.Sprintf("%s-%d.png", safeName(firstNonEmptyStr(sp.Name, "page")), w)
			rep.activity("截图 " + name)
			h := 812
			if w > 600 {
				h = 900
			}
			file := filepath.Join(dir, name)
			pw := playwright()
			path := firstNonEmptyStr(sp.Path, "/")
			args := append(pw[1:], "screenshot", fmt.Sprintf("--viewport-size=%d,%d", w, h))
			if sp.ReadySelector != "" {
				args = append(args, "--wait-for-selector", sp.ReadySelector, "--timeout", strconv.Itoa(screenshotReadyTimeoutMS))
			} else {
				args = append(args, "--wait-for-timeout=500")
			}
			args = append(args, "--full-page", e.url(path), file)
			cctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
			cmd := exec.Command(pw[0], args...)
			cmd.Dir = e.work
			cmd.Env = e.environ(ctx)
			var output bytes.Buffer
			cmd.Stdout, cmd.Stderr = &output, &output
			cmd.WaitDelay = 2 * time.Second
			process, err := processes.Start(cctx, cmd)
			if err == nil {
				done := make(chan error, 1)
				go func() { done <- process.Wait() }()
				select {
				case err = <-done:
				case <-cctx.Done():
					process.Stop("screenshot-timeout")
					<-done
					err = cctx.Err()
				}
			}
			cancel()
			if err != nil {
				detail := output.String()
				msg := fmt.Sprintf("截图 %s（%s）失败", name, path)
				if sp.ReadySelector != "" {
					if strings.Contains(detail, "page.waitForSelector: Timeout") {
						msg = fmt.Sprintf("截图未就绪：%s（%dpx）在 %dms 内未出现可见元素 %q", path, w, screenshotReadyTimeoutMS, sp.ReadySelector)
					} else {
						msg += fmt.Sprintf("（就绪条件：可见元素 %q）", sp.ReadySelector)
					}
					failures = append(failures, msg)
				}
				rep.log(fmt.Sprintf("%s：%v\n%s", msg, err, strings.TrimSpace(detail)))
				continue
			}
			data, err := os.ReadFile(file)
			if err != nil {
				continue
			}
			var res struct {
				ID string `json:"id"`
			}
			if _, err := n.upload(ctx, runID, name, data, &res); err != nil {
				rep.log("上传截图失败：" + err.Error())
				continue
			}
			out = append(out, model.Screenshot{Name: firstNonEmptyStr(sp.Name, "page"), Viewport: w, Path: sp.Path, ArtifactID: res.ID})
		}
	}
	return out, failures
}

func safeName(s string) string {
	var b strings.Builder
	for _, r := range s {
		if (r >= 'a' && r <= 'z') || (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') || r == '-' || r == '_' {
			b.WriteRune(r)
		}
	}
	if b.Len() == 0 {
		return "page"
	}
	return b.String()
}

// ---------- baseline: is a failing recipe check already failing on the target? ----------

type baselineCache struct {
	mu   sync.Mutex
	path string
	data map[string]string
}

func (n *Node) baseline() *baselineCache {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.base == nil {
		n.base = loadBaselineCache(filepath.Join(n.Dir, "space", "baseline.json"))
	}
	return n.base
}

// loadBaselineCache reads a cache of check results kept in a JSON file.
func loadBaselineCache(p string) *baselineCache {
	b := &baselineCache{path: p, data: map[string]string{}}
	if raw, err := os.ReadFile(p); err == nil {
		json.Unmarshal(raw, &b.data)
	}
	return b
}

func (b *baselineCache) get(k string) (string, bool) {
	b.mu.Lock()
	defer b.mu.Unlock()
	v, ok := b.data[k]
	return v, ok
}

func (b *baselineCache) put(k, v string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.data[k] = v
	if len(b.data) > 2000 {
		b.data = map[string]string{k: v}
	}
	raw, _ := json.Marshal(b.data)
	os.MkdirAll(filepath.Dir(b.path), 0o700)
	os.WriteFile(b.path, raw, 0o600)
}

func baselineKey(targetSHA string, r *Recipe, c model.Check, changed []string) string {
	def, _ := json.Marshal(c)
	h := sha256.New()
	h.Write([]byte("items\x00" + targetSHA)) // "items": entries hold a baselineRun
	h.Write(r.raw)
	h.Write(def)
	if changed != nil {
		h.Write([]byte("\x00" + strings.Join(changed, "\n")))
	}
	return hex.EncodeToString(h.Sum(nil))[:24]
}

// markBaseline reruns the failed recipe checks on the target branch (cached per target commit and check)
// and marks those whose every failed item fails there too as baseline_fail (failures.go). A check that did
// not finish there, or a target whose services do not start, waives nothing and is not cached.
// changed is handed to the checks there too, so a check that runs only what the change affects runs the
// same part of the suite on the target branch.
func (n *Node) markBaseline(ctx context.Context, spec store.RunSpec, r *Recipe, results []flow.CheckResult, changed []string, rep *reporter) {
	cache := n.baseline()
	var targetSHA string
	bare := filepath.Join(n.reposRoot(), store.RepoCacheName(spec.Repo.URL))
	targetSHA = strings.TrimSpace(gitOr(ctx, bare, "rev-parse", "origin/"+spec.Repo.Target))
	recipeChecks := map[string]model.Check{}
	for _, c := range r.Checks {
		recipeChecks[c.ID] = c
	}
	settle := func(i int, base baselineRun) {
		waived, note := compareBaseline(results[i].Items, results[i].TimedOut, base)
		if waived {
			results[i].Status = "baseline_fail"
		} else if note != "" {
			results[i].Summary = note
		}
	}
	var todo []int
	for i, res := range results {
		c, ok := recipeChecks[res.ID]
		if !ok || res.Status == "pass" || targetSHA == "" {
			continue
		}
		if v, ok := cache.get(baselineKey(targetSHA, r, c, changed)); ok {
			if base, ok := decodeBaseline(v); ok {
				settle(i, base)
				continue
			}
		}
		todo = append(todo, i)
	}
	if len(todo) == 0 {
		return
	}
	rep.activity("在目标分支上复查失败的检查")
	work := filepath.Join(n.Dir, "space", "work", spec.RunID+"-base")
	lock := n.repoLock(bare)
	lock.Lock()
	os.RemoveAll(work)
	_, addErr := git(ctx, bare, "worktree", "add", "-q", "-f", "--detach", work, targetSHA)
	lock.Unlock()
	if addErr != nil {
		rep.log("准备基线工作区失败：" + addErr.Error())
		return
	}
	defer func() {
		lock.Lock()
		git(context.WithoutCancel(ctx), bare, "worktree", "remove", "--force", work)
		lock.Unlock()
	}()
	env, broken := startEnv(ctx, work, r, rep)
	defer env.stop()
	if broken != nil {
		rep.log("目标分支上的服务起不来，没法比较，失败的检查照算：" + broken.Summary)
		return
	}
	env.changed = changed
	for _, i := range todo {
		c := recipeChecks[results[i].ID]
		res := env.check(ctx, c, rep)
		if res.Status == "error" || res.TimedOut {
			rep.log("检查 " + c.ID + " 在目标分支上没跑完，没法比较，失败照算")
			continue
		}
		base := baselineRun{Pass: res.Status == "pass", Items: res.Items}
		cache.put(baselineKey(targetSHA, r, c, changed), base.encode())
		settle(i, base)
	}
}

// ---------- the verify and integrate runs ----------

// verify runs the target branch's recipe and the task's own checks against the task branch.
func (n *Node) verify(ctx context.Context, spec store.RunSpec, rep *reporter) store.RunResult {
	rep.activity("准备验收")
	ph := newPhases()
	work, base, err := n.prepare(ctx, spec, rep, true)
	ph.mark("prepare")
	if errors.Is(err, errNoBranch) {
		// Recheck before verifying (spec cadora/dev-output-gate): nothing to verify, back to dev.
		msg := fmt.Sprintf("验收前复核：任务分支 %s 在远端不存在，退回开发", spec.Repo.Branch)
		rep.log(msg)
		return store.RunResult{Outcome: "failed", Summary: msg, NoBranch: true}
	}
	if err != nil {
		return store.RunResult{Outcome: "failed", Summary: "准备验收失败：" + err.Error()}
	}
	if n := countLines(gitOr(ctx, work, "rev-list", "--no-merges", "origin/"+spec.Repo.Target+".."+base)); n == 0 {
		msg := fmt.Sprintf("验收前复核：任务分支 %s（%s）相对 %s 没有新 commit，退回开发", spec.Repo.Branch, base[:min(7, len(base))], spec.Repo.Target)
		rep.log(msg)
		return store.RunResult{Outcome: "failed", Summary: msg, NoCommits: true, HeadSHA: base}
	}
	rep.log(fmt.Sprintf("验收前复核通过：%s 最新 commit %s", spec.Repo.Branch, base[:min(7, len(base))]))
	recipe, ok, err := loadRecipe(ctx, work, spec.Repo.Target)
	own, changesRecipe, ownErr := branchRecipe(ctx, work, spec.Repo.Target)
	ownRecipe := "" // why the task's own recipe was used
	switch {
	case changesRecipe && ownErr != nil:
		msg := "任务分支上的" + ownErr.Error()
		rep.log(msg)
		return store.RunResult{Outcome: "succeeded", Summary: msg, HeadSHA: base,
			Checks: []flow.CheckResult{{ID: "recipe", Status: "fail", Summary: msg, Output: ownErr.Error()}}}
	case changesRecipe && err != nil:
		ownRecipe = "目标分支的配方读不了（" + err.Error() + "）"
	case err != nil:
		return store.RunResult{Outcome: "failed", Summary: err.Error()}
	}
	if ownRecipe != "" {
		recipe, ok = own, true
		rep.log(ownRecipe + "，这个任务正是来改它的：按任务自己的配方验收，合并要人确认")
	}
	visual := visualChange(gitOr(ctx, work, "-c", "core.quotepath=false", "diff", "--name-only", "origin/"+spec.Repo.Target+"...HEAD"))
	if !ok && len(spec.Checks) == 0 && len(spec.Criteria) == 0 {
		rep.log("这个项目还没有验收配方（" + flow.RecipePath + "），任务也没有自己的检查")
		result := store.RunResult{Outcome: "succeeded", Summary: "没有验收配方", NoRecipe: true, HeadSHA: base}
		if visual {
			result.ScreenshotIssue = "未截到改动位置，缺少验收配方"
		}
		return result
	}
	if recipe == nil {
		recipe = &Recipe{}
	}
	// The checks of the rules this change touches run as recipe checks (rulechecks.go), so a failure that
	// is already on the target branch is marked as such rather than blamed on the task.
	if rc := ruleChecks(ctx, work, spec.Repo.Target, recipe.Checks, spec.Packs, filepath.Join(n.Dir, "space", "packs")); len(rc) > 0 {
		ids := make([]string, len(rc))
		for i, c := range rc {
			ids[i] = c.ID
		}
		rep.log("这次改动碰到的规则检查：" + strings.Join(ids, "、"))
		recipe.Checks = append(append([]model.Check{}, recipe.Checks...), rc...)
	}
	changed := strings.Fields(gitOr(ctx, work, "-c", "core.quotepath=false", "diff", "--name-only", "origin/"+spec.Repo.Target+"...HEAD"))
	if len(changed) == 0 {
		changed = nil // unknown: run everything
	}
	recipeChecks, skipped := skipUntouched(recipe.Checks, changed)
	for _, s := range skipped {
		rep.log(s.ID + "：" + s.Summary)
	}
	ph.mark("rules")
	release := n.acquireHeavy(ctx, rep, "验收")
	defer release()
	ph.mark("wait")
	recipe = recipe.forChecks(work, changed, append(append(append([]model.Check{}, recipeChecks...), spec.Checks...),
		recipe.regressionChecks(changed, len(spec.Keep) > 0)...), len(spec.Criteria) > 0 || spec.Usecase != nil)
	env, broken := startEnv(ctx, work, recipe, rep)
	defer func() { env.stop() }()
	if broken != nil && changesRecipe && ownRecipe == "" && ctx.Err() == nil {
		env.stop()
		ownRecipe = "目标分支的配方起不来服务（" + broken.Summary + "）"
		rep.log(ownRecipe + "，这个任务正是来改它的：换成任务自己的配方起服务，检查仍用目标分支的，合并要人确认")
		recipe = recipe.startedBy(own)
		env, broken = startEnv(ctx, work, recipe, rep)
	}
	env.changed = changed
	ph.mark("setup")
	results := append(append([]flow.CheckResult{}, skipped...), env.skipped...)
	if broken != nil {
		results = append(results, *broken)
	} else {
		all := append(append([]model.Check{}, recipeChecks...), spec.Checks...)
		for i, c := range all {
			rep.add(store.RunEvent{Kind: "progress", Current: i + 1, Total: len(all), Text: checkProgressLabel(c)})
			if res, ok := n.cachedPass(base, recipe, c); ok {
				// Passed on this very commit before (checkcache.go).
				rep.log("检查 " + c.ID + "：" + res.Summary)
				results = append(results, res)
				continue
			}
			res := env.check(ctx, c, rep)
			if res.TimedOut && changesRecipe && ctx.Err() == nil {
				if mine, ok := changedCheck(c, recipe, own); ok {
					// The target's version says nothing about the work, and this task is what repairs it.
					why := "目标分支的检查 " + c.ID + " 跑不完（" + res.Summary + "）"
					rep.log(why + "，这个任务正是来改它的：换成任务自己的写法再跑，合并要人确认")
					if ownRecipe != "" {
						why = ownRecipe + "；" + why
					}
					ownRecipe = why
					results = append(results, env.check(ctx, mine, rep))
					continue
				}
			}
			n.rememberPass(base, recipe, c, res)
			results = append(results, res)
		}
	}
	ph.mark("checks")
	if broken == nil {
		// Kept criteria: their tagged tests pass now, and (copied onto the target) failed before the change.
		results = append(results, n.regressionResults(ctx, spec, work, recipe, env, rep)...)
	}
	ph.mark("regression")
	if broken == nil && spec.Usecase != nil && len(spec.Usecase.Files) > 0 {
		results = append(results, usecaseCheck(n.runUsecase(ctx, env, work, spec.Usecase.Files, rep)))
	}
	ph.mark("usecase")
	var ai aiJudgement
	var screenshotEnvIssue string
	var usecase *store.UsecaseRun
	if broken == nil {
		before := ""
		var beforeErr error
		if visual {
			// The target branch's build for "before" screenshots, made once per target commit (basepreview.go).
			var stop func()
			before, stop, beforeErr = n.basePreview(ctx, spec, recipe, rep)
			defer stop()
			if beforeErr != nil {
				const summary = "环境问题，改动前预览准备失败"
				screenshotEnvIssue = summary + "：\n" + beforeErr.Error()
				rep.log(screenshotEnvIssue)
				results = append(results, flow.CheckResult{ID: "before-preview", Status: "error", Cause: flow.CauseEnv, Summary: summary, Output: beforeErr.Error()})
			}
		}
		// The verify bot judges the criteria no check covers, while the services are still up.
		ai = n.judgeCriteria(ctx, spec, work, env, visual, rep, before, beforeErr != nil)
		results = append(results, ai.checks...)
		if spec.Usecase != nil && len(spec.Usecase.Files) == 0 {
			var check flow.CheckResult
			check, usecase = n.newUsecase(ctx, spec, work, recipe, env, rep)
			results = append(results, check)
		}
	} else if visual {
		screenshotEnvIssue = "截图验收环境问题：\n" + firstNonEmptyStr(broken.Output, broken.Summary)
		rep.log(screenshotEnvIssue)
	}
	ph.mark("judge")
	if screenshotEnvIssue != "" {
		if ai.issue != "" {
			screenshotEnvIssue += "\n" + ai.issue
		}
		ai.issue = screenshotEnvIssue
	} else if visual && len(ai.shots) == 0 && ai.issue == "" {
		ai.issue = "未截到改动位置"
	}
	env.stop()
	if broken == nil {
		n.markBaseline(ctx, spec, recipe, results, changed, rep)
	}
	ph.mark("baseline")
	rep.log("各阶段耗时：" + ph.String())
	return store.RunResult{Outcome: "succeeded", Summary: fmt.Sprintf("跑了 %d 项检查", len(results)), Checks: results, NoRecipe: !ok, OwnRecipe: ownRecipe, Usecase: usecase, HeadSHA: base, Screenshots: ai.shots, ScreenshotIssue: ai.issue, Phases: ph.ms,
		CostUSD: ai.usage.Usage.CostUSD, TokenUsage: ai.usage.Usage.TokenUsage, Windows: ai.usage.Usage.Windows}
}

// integrate lands the task branch on the target as one squashed commit (spec cadora/merge-strategy): it first
// merges the latest target into the task branch locally and reruns the task's checks, and only when they
// pass pushes the branch and lands it — a fast-forward push of the squashed commit (direct) or a
// squash-merged pull request (pr, via gh). A branch that fell behind is synced, not a reason to stop; a
// sync conflict or a failed check stops before anything is merged and the task goes back to its bot.
func (n *Node) integrate(ctx context.Context, spec store.RunSpec, rep *reporter) store.RunResult {
	failed := func(format string, args ...any) store.RunResult {
		msg := fmt.Sprintf(format, args...)
		rep.log("错误：" + msg)
		return store.RunResult{Outcome: "failed", Summary: msg}
	}
	rep.activity("准备合并")
	work, base, err := n.prepare(ctx, spec, rep, true)
	if err != nil {
		r := failed(store.MergePrepareFailed+"%v", err)
		r.NoBranch = errors.Is(err, errNoBranch)
		return r
	}
	target := "origin/" + spec.Repo.Target
	var autoResolved []string
	s := &targetSync{
		n:            n,
		work:         work,
		spec:         spec,
		base:         base,
		rep:          rep,
		autoResolved: &autoResolved,
		repoLock:     n.repoLock(filepath.Join(n.reposRoot(), store.RepoCacheName(spec.Repo.URL))),
	}
	if r := s.run(ctx, false); r != nil {
		r.AutoResolved = autoResolved
		return *r
	}
	targetHead := strings.TrimSpace(gitOr(ctx, work, "rev-parse", target))
	head := strings.TrimSpace(gitOr(ctx, work, "rev-parse", "HEAD"))
	if head == "" || targetHead == "" {
		return failed("无法读取任务分支或 %s 的最新提交", spec.Repo.Target)
	}
	if tree := treeOf(ctx, work, "HEAD"); tree != "" && tree == treeOf(ctx, work, target) {
		summary := "目标分支 " + spec.Repo.Target + " 已包含此任务的全部改动"
		rep.log(summary)
		return store.RunResult{Outcome: "succeeded", Summary: summary, Merged: true, AlreadyIncluded: true, BaseSHA: base, AutoResolved: autoResolved}
	}
	if r := s.push(ctx); r != nil {
		r.AutoResolved = autoResolved
		return *r
	}
	var pushedAt int64
	subject := squashSubject(spec)
	switch spec.Merge.Mode {
	case "direct":
		// The squashed commit carries the synced branch's end state on top of the target: one commit per task.
		raw, err := git(ctx, work, "commit-tree", "HEAD^{tree}", "-p", targetHead, "-m", subject)
		if err != nil {
			return failed("压成一个提交失败：%v", err)
		}
		head = strings.TrimSpace(raw)
		rep.activity("压缩合并到 " + spec.Repo.Target)
		// A plain push only fast-forwards: if the target moved again meanwhile it is rejected and the run retries.
		if _, err := git(ctx, work, "push", "-q", "origin", head+":refs/heads/"+spec.Repo.Target); err != nil {
			return failed("推送到 %s 失败（可能刚有别的提交，重试即可）：%v", spec.Repo.Target, err)
		}
		pushedAt = time.Now().UnixMilli()
	default: // pr
		if _, err := exec.LookPath("gh"); err != nil {
			return failed("这台空间上没有 gh，无法走 PR；装好并登录 gh，或在项目设置里把合并方式改成「直接推送」")
		}
		rep.activity("创建 PR")
		out, err := ghRun(ctx, work, spec.Repo.URL, "pr", "create", "--base", spec.Repo.Target, "--head", spec.Repo.Branch, "--title", subject, "--body", "由 "+brand.Name+" 合并："+spec.TaskID)
		if err != nil && !strings.Contains(out, "already exists") {
			return failed("创建 PR 失败：%s", strings.TrimSpace(out))
		}
		// gh prints the PR URL both on creation and when the PR already exists.
		match := prURL.FindStringSubmatch(out)
		if match == nil {
			return failed("无法从 gh 输出确认 PR 编号：%s", strings.TrimSpace(out))
		}
		number := match[1]
		if r := landPR(ctx, work, spec, number, base, rep, func() *store.RunResult { return s.run(ctx, true) }); r != nil {
			r.AutoResolved = autoResolved
			return *r
		}
		head = mergedPRCommit(ctx, work, spec, number, strings.TrimSpace(gitOr(ctx, work, "rev-parse", "HEAD")))
	}
	return store.RunResult{Outcome: "succeeded", Summary: "已压缩合并到 " + spec.Repo.Target, Merged: true, Pushed: head != "", PushedAt: pushedAt, MergeSHA: head, BaseSHA: base, HeadSHA: head, AutoResolved: autoResolved}
}

var prURL = regexp.MustCompile(`(?m)^\s*https?://[^\s]+/pull/([1-9][0-9]*)/?\s*$`)

// The target may already have advanced. Only use the PR for the synced task head.
func mergedPRCommit(ctx context.Context, work string, spec store.RunSpec, number, head string) string {
	out, err := ghRun(ctx, work, spec.Repo.URL, "pr", "view", number, "--json", "state,baseRefName,headRefOid,mergeCommit")
	var pr struct {
		State, BaseRefName, HeadRefOID string
		MergeCommit                    struct{ OID string }
	}
	if err != nil || json.Unmarshal([]byte(out), &pr) != nil || pr.State != "MERGED" ||
		pr.BaseRefName != spec.Repo.Target || head == "" || pr.HeadRefOID != head {
		return ""
	}
	return pr.MergeCommit.OID
}

// targetSync brings the task branch (the detached HEAD in work) up to the latest target before a merge.
type targetSync struct {
	n            *Node // for the heavy-step limit (nil in tests: no limit)
	work         string
	spec         store.RunSpec
	base         string
	rep          *reporter
	autoResolved *[]string
	repoLock     *sync.Mutex
	// syncedTo is the target commit the branch was last synced to and checked against: the same batch of
	// target commits is synced once, however often the merge is retried or GitHub reports the branch behind.
	syncedTo string
	// dirty: HEAD has a sync merge the task branch on origin does not have yet.
	dirty bool
}

// checkForbidden refuses a branch that adds or changes files under the project's forbidden paths (task
// outputs: screenshots, patches, check scripts), for every project and target. It compares the synced
// trees, including when the target was already an ancestor; with rename detection off, moving a file out
// is a deletion (allowed, so a cleanup can land) and moving one in an addition.
func (s *targetSync) checkForbidden(ctx context.Context, targetHead string) *store.RunResult {
	forbidden := forbiddenPaths(ctx, s.work, s.spec.Repo.Target)
	if len(forbidden) == 0 {
		return nil
	}
	args := append([]string{"diff", "--no-renames", "--diff-filter=d", "--name-only", "-z", targetHead, "HEAD", "--"}, forbidden...)
	raw, err := git(ctx, s.work, args...)
	if err != nil {
		return &store.RunResult{Outcome: "failed", Summary: "读取 " + strings.Join(forbidden, "、") + " 的改动失败：" + err.Error(), BaseSHA: s.base}
	}
	if raw == "" {
		return nil
	}
	paths := strings.Split(strings.TrimSuffix(raw, "\x00"), "\x00")
	reason := fmt.Sprintf("%s 下新增或修改的任务产物（截图、日志、patch、检查脚本等）不能合入 %s：进了仓库就会一直留在历史里。"+
		"请从提交中移除以下改动，证据放在任务附件或仓库外的 $%s 目录，不要提交。"+
		"如果这是项目自己需要的目录，在目标分支的 %s 里用 forbidden_paths 调整。\n- %s",
		strings.Join(forbidden, "、"), s.spec.Repo.Target, EvidenceDirEnv, flow.RecipePath, strings.Join(paths, "\n- "))
	s.rep.log(reason)
	return &store.RunResult{Outcome: "failed", NoRetry: true, Summary: reason, BaseSHA: s.base}
}

// run merges the latest target into the branch unless it already contains it, then reruns the task's
// checks. nil means the branch is up to date and its checks pass. fetch fetches origin first (a later
// sync, while a pull request waits); the first one relies on the fetch prepare did, and pushes nothing.
func (s *targetSync) run(ctx context.Context, fetch bool) *store.RunResult {
	stop := func(format string, args ...any) *store.RunResult {
		msg := fmt.Sprintf(format, args...)
		s.rep.log("错误：" + msg)
		return &store.RunResult{Outcome: "failed", Summary: msg, BaseSHA: s.base}
	}
	if fetch {
		if s.repoLock != nil {
			s.repoLock.Lock()
		}
		err := fetchOrigin(ctx, s.work, s.rep, "origin")
		if s.repoLock != nil {
			s.repoLock.Unlock()
		}
		if err != nil {
			return stop("fetch 失败：%v", err)
		}
	}
	name := s.spec.Repo.Target
	target := "origin/" + name
	targetHead := strings.TrimSpace(gitOr(ctx, s.work, "rev-parse", target))
	if targetHead == "" {
		return stop("目标分支 %s 不存在", name)
	}
	if targetHead == s.syncedTo {
		return nil
	}
	if _, err := git(ctx, s.work, "merge-base", "--is-ancestor", target, "HEAD"); err == nil {
		if blocked := s.checkForbidden(ctx, targetHead); blocked != nil {
			return blocked
		}
		s.syncedTo = targetHead
		s.rep.log(fmt.Sprintf("任务分支已包含最新的 %s（%s），不用再同步", name, shortRev(targetHead)))
		return nil
	}
	recipe, hasRecipe, _ := loadRecipe(ctx, s.work, name)
	own, changesRecipe, ownErr := branchRecipe(ctx, s.work, name)
	malformed := recipe == nil && hasRecipe
	changesRecipe = changesRecipe && ownErr == nil
	if recipe == nil {
		recipe, hasRecipe = &Recipe{}, false
		if changesRecipe && malformed {
			recipe, hasRecipe = own, true // as verify did
		}
	}
	hasChecks := (hasRecipe && len(recipe.Checks) > 0) || len(s.spec.Checks) > 0
	s.rep.activity(fmt.Sprintf("把最新的 %s（%s）合并进任务分支", name, shortRev(targetHead)))
	// Insertions on both sides are kept only when checks run on the result before it lands.
	left, resolved, err := mergeTargetIn(ctx, s.work, target, "合入最新的 "+name, hasChecks, s.rep)
	if err != nil {
		return stop("把最新的 %s 合并进任务分支失败：%v", name, err)
	}
	if len(left) > 0 {
		s.rep.log("同步 " + name + " 时有冲突，不发起合并：" + strings.Join(left, "、"))
		return &store.RunResult{Outcome: "failed", Summary: "同步最新的 " + name + " 时有冲突", Conflict: true, ConflictFiles: left, BaseSHA: s.base}
	}
	*s.autoResolved = append(*s.autoResolved, resolved...)
	if blocked := s.checkForbidden(ctx, targetHead); blocked != nil {
		return blocked
	}
	s.syncedTo, s.dirty = targetHead, true
	// Rerun the task's checks on the synced branch: the recipe's pre-merge checks (all of them when a
	// conflict was settled by script) and the task's own acceptance checks.
	ids := recipe.PreMerge
	if len(resolved) > 0 && len(ids) == 0 {
		for _, c := range recipe.Checks {
			ids = append(ids, c.ID)
		}
	}
	var todo []model.Check
	if hasRecipe {
		for _, c := range recipe.Checks {
			if containsStr(ids, c.ID) {
				todo = append(todo, c)
			}
		}
	}
	changed := strings.Fields(gitOr(ctx, s.work, "-c", "core.quotepath=false", "diff", "--name-only", "origin/"+s.spec.Repo.Target+"...HEAD"))
	if len(changed) == 0 {
		changed = nil // unknown: run everything
	} else {
		todo, _ = skipUntouched(todo, changed) // checks whose paths the change does not touch are not rerun
	}
	todo = append(todo, s.spec.Checks...)
	if len(todo) > 0 {
		s.rep.activity(fmt.Sprintf("同步后重跑 %d 项检查", len(todo)))
		release := s.n.acquireHeavy(ctx, s.rep, "重跑检查")
		env, broken := startEnv(ctx, s.work, recipe.forChecks(s.work, changed, todo, false), s.rep)
		if broken != nil && changesRecipe && ctx.Err() == nil {
			env.stop()
			env, broken = startEnv(ctx, s.work, recipe.startedBy(own).forChecks(s.work, changed, todo, false), s.rep)
		}
		var checks []flow.CheckResult
		if broken != nil {
			checks = append(checks, *broken)
		} else {
			for _, c := range todo {
				res := env.check(ctx, c, s.rep)
				if res.TimedOut && changesRecipe && ctx.Err() == nil {
					if mine, ok := changedCheck(c, recipe, own); ok { // as verify did
						res = env.check(ctx, mine, s.rep)
					}
				}
				checks = append(checks, res)
			}
		}
		env.stop()
		release()
		var bad []string
		for _, c := range checks {
			if c.Status != "pass" {
				bad = append(bad, c.ID)
			}
		}
		if len(bad) > 0 {
			s.rep.log("同步 " + name + " 后检查没通过，不发起合并：" + strings.Join(bad, "、"))
			return &store.RunResult{Outcome: "failed", Summary: "同步最新的 " + name + " 后合并前检查没通过：" + strings.Join(bad, "、"), Checks: checks, BaseSHA: s.base}
		}
	}
	if fetch {
		return s.push(ctx)
	}
	return nil
}

// push puts the synced branch on origin. The sync only adds commits, so no force is needed; a rejected
// push means someone else pushed the task branch, and the run retries from there.
func (s *targetSync) push(ctx context.Context) *store.RunResult {
	if !s.dirty {
		return nil
	}
	s.rep.activity("推送任务分支")
	if _, err := git(ctx, s.work, "push", "-q", "origin", "HEAD:refs/heads/"+s.spec.Repo.Branch); err != nil {
		msg := "推送任务分支失败：" + err.Error()
		s.rep.log("错误：" + msg)
		return &store.RunResult{Outcome: "failed", Summary: msg, BaseSHA: s.base}
	}
	s.dirty = false
	return nil
}

// mergeTargetIn merges target into the detached HEAD in work as a merge commit with the given message.
// Conflicts are settled by script where it can be (autoResolve); what is left aborts the merge, leaves
// HEAD as it was and is returned. resolved lists what the script settled.
func mergeTargetIn(ctx context.Context, work, target, msg string, allowUnion bool, rep *reporter) (left, resolved []string, err error) {
	if _, err := git(ctx, work, "merge", "-q", "--no-ff", "-m", msg, target); err != nil {
		files := unmerged(ctx, work)
		// Stopped yet nothing unmerged: rerere settled every conflict from earlier resolutions.
		if len(files) == 0 && !merging(ctx, work) {
			git(ctx, work, "merge", "--abort")
			return nil, nil, err
		}
		if len(files) > 0 {
			if left, resolved = autoResolve(ctx, work, allowUnion, rep); len(left) > 0 {
				git(ctx, work, "merge", "--abort")
				return left, nil, nil
			}
		}
		if _, err := git(ctx, work, "commit", "-q", "--no-edit"); err != nil {
			git(ctx, work, "merge", "--abort")
			return nil, nil, err
		}
	}
	return nil, resolved, nil
}

// squashSubject is the message of the task's one commit on the target: a single line saying what the
// task did — its number and title, never a raw payload.
func squashSubject(spec store.RunSpec) string {
	title := strings.TrimSpace(firstLine(spec.Title, ""))
	if title == "" || strings.HasPrefix(title, "{") || strings.HasPrefix(title, "[") {
		return spec.TaskID + ": 合并任务改动"
	}
	return spec.TaskID + ": " + title
}

func treeOf(ctx context.Context, work, rev string) string {
	return strings.TrimSpace(gitOr(ctx, work, "rev-parse", rev+"^{tree}"))
}

func shortRev(sha string) string { return sha[:min(7, len(sha))] }

// prPoll is how often landPR looks at a pull request it is waiting on (tests shorten it).
var prPoll = 15 * time.Second

// landPR squash-merges the task's pull request once the target's branch rules allow it. A protected
// target usually requires CI checks — and often that the branch is up to date — so merging right after
// the push may be refused. Instead of failing, it waits for the checks, syncs again (resync: merge the
// target in, rerun the checks, push) when the target moved on, and stops only for what a rerun cannot
// fix: failed CI or checks (back to dev), a conflict (back to dev), or a rule only a person can satisfy.
// nil means merged.
func landPR(ctx context.Context, work string, spec store.RunSpec, number, base string, rep *reporter, resync func() *store.RunResult) *store.RunResult {
	const (
		maxSyncs = 5
		maxStuck = 4 // polls with nothing pending and the merge still refused
	)
	failed := func(format string, args ...any) *store.RunResult {
		msg := fmt.Sprintf(format, args...)
		rep.log("错误：" + msg)
		return &store.RunResult{Outcome: "failed", Summary: msg}
	}
	// One task, one commit on the target: always squash, with a one-line message (an empty body keeps
	// GitHub from listing every commit of the branch).
	args := []string{"pr", "merge", number, "--squash", "--subject", squashSubject(spec), "--body", ""}
	syncs, stuck := 0, 0
	for ctx.Err() == nil {
		rep.activity("压缩合并 PR")
		out, err := ghRun(ctx, work, spec.Repo.URL, args...)
		if err == nil {
			return nil
		}
		refused := lastLine(out)
		st, verr := prStatus(ctx, work, spec.Repo.URL, number)
		if verr != nil {
			return failed("合并 PR 失败：%s", strings.TrimSpace(out))
		}
		if st.State == "MERGED" {
			return nil
		}
		if st.State == "CLOSED" {
			return failed("PR 已被关闭，没有合并")
		}
		if bad := st.failedChecks(); len(bad) > 0 {
			rep.log("CI 没通过：" + strings.Join(checkNames(bad), "、"))
			return &store.RunResult{Outcome: "failed", Summary: "CI 没通过：" + strings.Join(checkNames(bad), "、"), Checks: bad, BaseSHA: base}
		}
		switch {
		case st.MergeStateStatus == "BEHIND" || st.MergeStateStatus == "DIRTY":
			if syncs >= maxSyncs {
				return failed("%s 一直在前进，同步 %d 次后仍没赶上，稍后再合并", spec.Repo.Target, syncs)
			}
			syncs++
			stuck = 0
			rep.activity(fmt.Sprintf("%s 前进了，把最新的合并进任务分支（第 %d 次）", spec.Repo.Target, syncs))
			if resync != nil {
				if r := resync(); r != nil {
					return r
				}
			}
		case st.pending > 0:
			stuck = 0
			rep.activity(fmt.Sprintf("等 CI 检查（%d 项还在跑）", st.pending))
		default:
			// Nothing pending and still refused: checks may not have registered yet right after a push,
			// or the rule needs something only a person can give (an approving review, say).
			stuck++
			if stuck >= maxStuck {
				return failed("合并被 %s 的分支规则挡住（CI 都过了，可能需要人工审批）：%s", spec.Repo.Target, refused)
			}
			rep.activity("合并被分支规则挡住，等一会儿再试")
		}
		sleep(ctx, prPoll)
	}
	return failed("等待合并超时")
}

type prState struct {
	State            string `json:"state"`
	MergeStateStatus string `json:"mergeStateStatus"`
	Checks           []struct {
		Name       string `json:"name"`    // check run
		Context    string `json:"context"` // commit status
		Status     string `json:"status"`
		Conclusion string `json:"conclusion"`
		State      string `json:"state"`
		DetailsURL string `json:"detailsUrl"`
		TargetURL  string `json:"targetUrl"`
	} `json:"statusCheckRollup"`
	pending int
}

func prStatus(ctx context.Context, work, repo, number string) (*prState, error) {
	out, err := ghRun(ctx, work, repo, "pr", "view", number, "--json", "state,mergeStateStatus,statusCheckRollup")
	if err != nil {
		return nil, fmt.Errorf("%s", strings.TrimSpace(out))
	}
	var st prState
	if err := json.Unmarshal([]byte(out), &st); err != nil {
		return nil, err
	}
	for _, c := range st.Checks {
		if c.Context != "" { // commit status: PENDING, EXPECTED, SUCCESS, FAILURE, ERROR
			if c.State == "PENDING" || c.State == "EXPECTED" {
				st.pending++
			}
		} else if c.Status != "COMPLETED" {
			st.pending++
		}
	}
	return &st, nil
}

// failedChecks lists finished checks that did not pass, as check results the flow can report.
func (st *prState) failedChecks() []flow.CheckResult {
	var bad []flow.CheckResult
	for _, c := range st.Checks {
		name, url, failedNow := c.Name, c.DetailsURL, false
		if c.Context != "" {
			name, url, failedNow = c.Context, c.TargetURL, c.State == "FAILURE" || c.State == "ERROR"
		} else if c.Status == "COMPLETED" {
			switch c.Conclusion {
			case "FAILURE", "TIMED_OUT", "CANCELLED", "ACTION_REQUIRED", "STARTUP_FAILURE":
				failedNow = true
			}
		}
		if failedNow {
			summary := "GitHub CI 没通过"
			if url != "" {
				summary += "，详情：" + url
			}
			bad = append(bad, flow.CheckResult{ID: "CI · " + name, Status: "fail", Summary: summary})
		}
	}
	return bad
}

func checkNames(cs []flow.CheckResult) []string {
	names := make([]string, len(cs))
	for i, c := range cs {
		names[i] = strings.TrimPrefix(c.ID, "CI · ")
	}
	return names
}

// ghRun runs gh in dir against the host of repo (see onboard.GHEnv).
func ghRun(ctx context.Context, dir, repo string, args ...string) (string, error) {
	cmd := onboard.GHCommand(ctx, repo, args...)
	cmd.Dir = dir
	out, err := cmd.CombinedOutput()
	return string(out), err
}

func containsStr(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

func shortCmd(c string) string {
	r := []rune(strings.TrimSpace(c))
	if len(r) > 40 {
		return string(r[:40]) + "…"
	}
	return string(r)
}

func lastLine(s string) string {
	lines := strings.Split(strings.TrimSpace(s), "\n")
	return strings.TrimSpace(lines[len(lines)-1])
}

func firstNonEmptyStr(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

func errString(err error) string {
	if err == nil {
		return ""
	}
	return err.Error()
}

// lineTail keeps the last lines of output and forwards complete lines to the run log.
type lineTail struct {
	mu      sync.Mutex
	max     int
	lines   []string
	partial string
	first   string // the first line that reads like an error, kept when later output pushes it out of lines
	rep     *reporter
	line    func(string) // called with every line; optional
}

func (t *lineTail) Write(p []byte) (int, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	t.partial += string(p)
	for {
		i := strings.IndexByte(t.partial, '\n')
		if i < 0 {
			break
		}
		t.push(t.partial[:i])
		t.partial = t.partial[i+1:]
	}
	return len(p), nil
}

func (t *lineTail) push(l string) {
	if t.line != nil {
		t.line(l)
	}
	if t.first == "" && isErrorLine(l) {
		t.first = l
	}
	t.lines = append(t.lines, l)
	if len(t.lines) > t.max {
		t.lines = t.lines[len(t.lines)-t.max:]
	}
	if t.rep != nil {
		t.rep.log(l)
	}
}

func (t *lineTail) flush() {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.partial != "" {
		t.push(t.partial)
		t.partial = ""
	}
}

func (t *lineTail) usefulError() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return usefulError(firstNonEmptyStr(t.first, strings.Join(t.lines, "\n")))
}

func (t *lineTail) String() string {
	t.mu.Lock()
	defer t.mu.Unlock()
	return strings.Join(t.lines, "\n")
}
