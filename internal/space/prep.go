package space

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// ---------- how long each step of preparing took ----------

const (
	stepDeps  = "依赖准备"
	stepBuild = "前端构建"
	stepReady = "服务就绪"
)

// phaseMark starts an output line with which a recipe's start command names the step it is entering, e.g.
// "cadora-phase: 前端构建" before it builds and "cadora-phase: 服务就绪" before it serves. A start command
// that prints none counts as one step.
const phaseMark = "cadora-phase:"

type prepStep struct {
	name    string
	service string // for stepReady: each service has its own
	took    time.Duration
}

func (s prepStep) label() string {
	if s.service != "" {
		return s.name + "（" + s.service + "）"
	}
	return s.name
}

// prepTimes times setup and service startup, so a failure says which step it was in and how long each took.
type prepTimes struct {
	mu      sync.Mutex
	steps   []prepStep
	since   time.Time // when the last step started; zero: it is over
	service string    // the service being started
	marked  bool      // it has named a step itself
}

func (p *prepTimes) close() {
	if !p.since.IsZero() {
		p.steps[len(p.steps)-1].took += time.Since(p.since)
		p.since = time.Time{}
	}
}

func (p *prepTimes) open(name, service string) {
	p.close()
	if n := len(p.steps); n == 0 || p.steps[n-1].name != name || p.steps[n-1].service != service {
		p.steps = append(p.steps, prepStep{name: name, service: service})
	}
	p.since = time.Now()
}

func (p *prepTimes) setup() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.open(stepDeps, "")
}

func (p *prepTimes) start(service string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.open(stepReady, service)
	p.service, p.marked = service, false
}

func (p *prepTimes) done() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.close()
	p.service = ""
}

// line reads one output line of service's start command. Lines after the service is up change nothing.
func (p *prepTimes) line(service, l string) {
	name, ok := strings.CutPrefix(strings.TrimSpace(l), phaseMark)
	name = strings.TrimSpace(name)
	if !ok || name == "" {
		return
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.service != service {
		return
	}
	owner := ""
	if name == stepReady {
		owner = service
	}
	if !p.marked {
		// What ran before the first mark belongs to the step it names.
		p.marked = true
		p.steps[len(p.steps)-1].name, p.steps[len(p.steps)-1].service = name, owner
		return
	}
	p.open(name, owner)
}

// report returns the last step and the time of every step; pending are the steps that come after, listed as
// not started unless the last one is among them.
func (p *prepTimes) report(pending ...string) (last, all string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	parts := make([]string, 0, len(p.steps)+len(pending))
	for i, s := range p.steps {
		took := s.took
		if i == len(p.steps)-1 {
			last = s.name
			if !p.since.IsZero() {
				took += time.Since(p.since)
			}
		}
		parts = append(parts, fmt.Sprintf("%s %.1fs", s.label(), took.Seconds()))
	}
	for _, name := range pending {
		if last != name {
			parts = append(parts, name+" 未开始")
		}
	}
	return last, strings.Join(parts, "、")
}

// ---------- which services a round needs ----------

// forChecks returns the recipe for a round that runs these checks. A service that only serves the built
// front end (it has a site) is not needed when the change touches nothing of the front end and no check
// refers to it: it is not started, or, when the AI verify bot still judges criteria (judged) and may want to
// look, started without its failure counting. When in doubt the service is needed.
func (r *Recipe) forChecks(work string, changed []string, checks []model.Check, judged bool) *Recipe {
	out := *r
	out.Services = append([]Service(nil), r.Services...)
	if changed == nil || visualChange(strings.Join(changed, "\n")) {
		return &out
	}
	for i := range out.Services {
		sv := &out.Services[i]
		root, _, nested := strings.Cut(filepath.ToSlash(filepath.Clean(sv.Site)), "/")
		if strings.TrimSpace(sv.Site) == "" || !nested || touches([]string{root + "/"}, changed) {
			continue
		}
		if needsService(work, sv.Name, root, i == 0, checks) {
			continue
		}
		sv.optional, sv.skip = true, !judged
	}
	return &out
}

// needsService reports whether a check uses the service's address or its front end's directory, in its own
// command or in a script of the repository the command names.
func needsService(work, name, root string, first bool, checks []model.Check) bool {
	refs := `\{\{port:` + regexp.QuoteMeta(name) + `\}\}|\b(BASE_URL|PORT|SERVICE_LOG)_` + envName(name) + `\b`
	if first {
		refs += `|\{\{port\}\}|\b(BASE_URL|PORT)\b`
	}
	uses := regexp.MustCompile(refs)
	for _, c := range checks {
		if c.HTTP != nil && c.HTTP.URL != "" {
			relative := !absoluteHTTPURL(c.HTTP.URL)
			if (first && relative) || uses.MatchString(c.HTTP.URL+"\n"+c.HTTP.Body) {
				return true
			}
			continue
		}
		if uses.MatchString(c.Run) {
			return true
		}
		for _, word := range strings.FieldsFunc(c.Run, func(r rune) bool { return strings.ContainsRune(" \t\n;|&()<>'\"`=", r) }) {
			word = filepath.Clean(word)
			if word == root || strings.HasPrefix(word, root+"/") {
				return true
			}
			if !filepath.IsLocal(word) {
				continue
			}
			file := filepath.Join(work, word)
			if st, err := os.Stat(file); err != nil || !st.Mode().IsRegular() || st.Size() > 1<<20 {
				continue
			}
			if raw, err := os.ReadFile(file); err == nil && uses.Match(raw) {
				return true
			}
		}
	}
	return false
}

// regressionChecks are the regression commands a round with kept criteria may run on the changed files.
func (r *Recipe) regressionChecks(changed []string, keep bool) []model.Check {
	if !keep {
		return nil
	}
	var out []model.Check
	for _, ru := range r.Regression {
		var files []string
		for _, f := range changed {
			if globMatch(ru.Match, f) {
				files = append(files, f)
			}
		}
		if len(files) > 0 {
			out = append(out, model.Check{Run: regressionCommand(ru.Run, files)})
		}
	}
	return out
}

// leaveOut records a service this round goes on without; its address is no longer handed to anything.
func (e *verifyEnv) leaveOut(sv Service, why string, rep *reporter) {
	if e.down == nil {
		e.down = map[string]bool{}
	}
	e.down[sv.Name] = true
	res := flow.CheckResult{ID: "service-" + sv.Name, Status: "skip", Summary: why + "；这一轮的检查不涉及它，跳过"}
	e.skipped = append(e.skipped, res)
	rep.log(res.Summary)
}
