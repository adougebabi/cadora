// Package space is the node side of the space protocol (design §5): a machine that runs agent work.
// It only ever connects out to the control plane: join once, then hello → next (long poll) → events → result.
package space

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"time"

	"cadora/internal/engine"
	"cadora/internal/model"
	"cadora/internal/processes"
	"cadora/internal/store"
)

// Config is what `space join` saves (0600) in <data>/space/config.json.
type Config struct {
	Server  string   `json:"server"`
	SpaceID string   `json:"spaceId"`
	Token   string   `json:"token"`
	Name    string   `json:"name"`
	Slots   int      `json:"slots"`
	Labels  []string `json:"labels"`
	// NoAutoUpdate: keep this program when the control plane offers a newer one (also --no-auto-update).
	NoAutoUpdate          bool   `json:"noAutoUpdate,omitempty"`
	PatrolIntervalSeconds int    `json:"patrolIntervalSeconds,omitempty"`
	DependencyCacheBytes  *int64 `json:"dependencyCacheBytes,omitempty"`
	// HeavyRuns caps verifications (setup, services, checks) running at once on this space (heavy.go);
	// 0 means half the slots, at least one.
	HeavyRuns int `json:"heavyRuns,omitempty"`
}

func configPath(dir string) string { return filepath.Join(dir, "space", "config.json") }

func LoadConfig(dir string) (*Config, error) {
	raw, err := os.ReadFile(configPath(dir))
	if errors.Is(err, os.ErrNotExist) {
		return nil, fmt.Errorf("this machine has not joined yet; run `space join` with an invite from the Spaces page")
	}
	if err != nil {
		return nil, err
	}
	var c Config
	return &c, json.Unmarshal(raw, &c)
}

// Detect reports what this machine can do.
func Detect() store.Detected {
	d := store.Detected{OS: runtime.GOOS, Arch: runtime.GOARCH, CPUs: runtime.NumCPU(), MemoryM: memoryMB(), Engines: []string{}}
	_, err := exec.LookPath("docker")
	d.Docker = err == nil
	d.Browser = hasBrowser()
	for _, e := range engine.All() {
		if e.Available() {
			d.Engines = append(d.Engines, e.Info().Key)
		}
	}
	return d
}

func memoryMB() int64 {
	if raw, err := os.ReadFile("/proc/meminfo"); err == nil {
		for _, line := range strings.Split(string(raw), "\n") {
			if f := strings.Fields(line); len(f) >= 2 && f[0] == "MemTotal:" {
				kb, _ := strconv.ParseInt(f[1], 10, 64)
				return kb / 1024
			}
		}
	}
	if out, err := exec.Command("sysctl", "-n", "hw.memsize").Output(); err == nil {
		b, _ := strconv.ParseInt(strings.TrimSpace(string(out)), 10, 64)
		return b / (1 << 20)
	}
	return 0
}

func hasBrowser() bool {
	for _, b := range []string{"chromium", "chromium-browser", "google-chrome"} {
		if _, err := exec.LookPath(b); err == nil {
			return true
		}
	}
	home, _ := os.UserHomeDir()
	entries, _ := os.ReadDir(filepath.Join(home, ".cache", "ms-playwright"))
	for _, e := range entries {
		if strings.HasPrefix(e.Name(), "chromium") {
			return true
		}
	}
	return false
}

// Join trades an invite for a space token and saves the configuration.
func Join(dir, server, invite, name string, slots int, labels []string) (*Config, error) {
	server = strings.TrimRight(server, "/")
	body, _ := json.Marshal(map[string]any{"invite": invite, "name": name, "slots": slots, "labels": labels, "detected": Detect()})
	res, err := http.Post(server+"/space/v1/join", "application/json", bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	var out struct {
		SpaceID string `json:"spaceId"`
		Token   string `json:"token"`
		Error   *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	json.NewDecoder(res.Body).Decode(&out)
	if res.StatusCode != 200 {
		msg := res.Status
		if out.Error != nil {
			msg = out.Error.Message
		}
		return nil, fmt.Errorf("join failed: %s", msg)
	}
	c := &Config{Server: server, SpaceID: out.SpaceID, Token: out.Token, Name: name, Slots: slots, Labels: labels}
	if err := os.MkdirAll(filepath.Dir(configPath(dir)), 0o700); err != nil {
		return nil, err
	}
	raw, _ := json.MarshalIndent(c, "", "  ")
	return c, os.WriteFile(configPath(dir), raw, 0o600)
}

// Node runs work for the control plane.
type Node struct {
	Dir     string
	Cfg     *Config
	Version string
	// Build identifies the space side of this program (spacebuild.ID).
	Build string
	HTTP  *http.Client
	Log   *log.Logger
	// NoAutoUpdate keeps this program even when the control plane offers a newer one.
	NoAutoUpdate bool
	// Executable is the program file an update replaces (tests); empty means this program.
	Executable string
	// CacheHome is the ~/.cache that verification recipes write to; empty leaves it alone (verifycache.go).
	CacheHome string
	// proc replaces /proc in tests, where other processes of the machine must not decide the result.
	proc string
	// runTimeout overrides a run's execution deadline in tests; nil uses spec.Engine.MaxMinutes.
	runTimeout func(store.RunSpec) time.Duration

	mu        sync.Mutex
	running   map[string]context.CancelFunc
	syncing   map[string]bool
	repoMu    map[string]*sync.Mutex // serializes operations per repository or dependency cache path
	checking  map[string]bool        // projects being checked now
	watching  bool                   // a target head report is under way (see watchTargets)
	watched   time.Time              // when the target heads were last reported
	custom    []engine.CustomDef     // engines defined in the app (from hello)
	gone      chan struct{}          // closed when the control plane no longer knows this space
	slots     int                    // regular slots (from the control plane)
	heavy     int                    // heavy steps running now (heavy.go), guarded by mu
	heavyRuns int                    // heavy step limit set on the Spaces page (0: default), guarded by mu
	taskRuns  map[string]int         // runs going on per task (leftovers.go), guarded by mu
	workers   map[int]bool           // worker indexes that are running
	runCtx    context.Context
	wg        sync.WaitGroup
	goneOnce  sync.Once
	base      *baselineCache
	passed    *baselineCache    // checks that passed on a task commit (checkcache.go), guarded by mu
	inUse     map[string]string // worktree directory → who has it now (a run reusing it, or the cleaner)
	recMu     sync.Mutex        // guards reuse.json
	upd       updateState       // self-update (update.go), guarded by mu

	// Dependency stores in use by runs, guarded by mu.
	cacheUsers map[string]int
	cacheDirty bool

	// housekeeping of worktrees and the disk figures reported in hello
	resources                model.SpaceResources
	cleanupResult            *store.CleanupResult
	reportReady              chan struct{}
	housekeeping             bool
	workOffset, branchOffset int
	workBytes, repoBytes     int64
	measured                 time.Time

	// whether this machine's browser really opens (browsercheck.go)
	browserTried bool
	browserError string
}

func (n *Node) call(ctx context.Context, method, path string, in, out any) (int, error) {
	var body io.Reader
	if in != nil {
		raw, _ := json.Marshal(in)
		body = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, n.Cfg.Server+"/space/v1"+path, body)
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "Bearer "+n.Cfg.Token)
	req.Header.Set("Content-Type", "application/json")
	res, err := n.HTTP.Do(req)
	if err != nil {
		return 0, err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNoContent {
		return res.StatusCode, nil
	}
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	if res.StatusCode >= 300 {
		return res.StatusCode, fmt.Errorf("%s %s: %d %s", method, path, res.StatusCode, strings.TrimSpace(string(raw)))
	}
	if out != nil {
		return res.StatusCode, json.Unmarshal(raw, out)
	}
	return res.StatusCode, nil
}

// upload sends one artifact file for a run.
func (n *Node) upload(ctx context.Context, runID, name string, data []byte, out any) (int, error) {
	req, err := http.NewRequestWithContext(ctx, "PUT", n.Cfg.Server+"/space/v1/runs/"+runID+"/artifacts/"+name, bytes.NewReader(data))
	if err != nil {
		return 0, err
	}
	req.Header.Set("Authorization", "Bearer "+n.Cfg.Token)
	res, err := n.HTTP.Do(req)
	if err != nil {
		return 0, err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if res.StatusCode >= 300 {
		return res.StatusCode, fmt.Errorf("upload %s: %d %s", name, res.StatusCode, strings.TrimSpace(string(raw)))
	}
	return res.StatusCode, json.Unmarshal(raw, out)
}

func (n *Node) runningIDs() []string {
	n.mu.Lock()
	defer n.mu.Unlock()
	ids := []string{}
	for id := range n.running {
		ids = append(ids, id)
	}
	return ids
}

// ErrRemoved: the control plane no longer knows this space (it was deleted in the app).
var ErrRemoved = errors.New("this space was removed in the app; to use this machine again, make a new invite on the Spaces page and join with it")

// detect is Detect plus the engines defined in the app whose program is installed here.
func (n *Node) detect() store.Detected {
	d := Detect()
	n.mu.Lock()
	defs := n.custom
	n.mu.Unlock()
	for _, def := range defs {
		if engine.Builtin(def.Key) || contains(d.Engines, def.Key) {
			continue
		}
		if (engine.Custom{Def: def}).Available() {
			d.Engines = append(d.Engines, def.Key)
		}
	}
	return d
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}

// customEngine returns the engine defined in the app with this key, as this space last heard of it.
func (n *Node) customEngine(key string) (engine.CustomDef, bool) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for _, d := range n.custom {
		if d.Key == key {
			return d, true
		}
	}
	return engine.CustomDef{}, false
}

// detectWithDisk is detect plus the last measured disk use and the update status.
func (n *Node) detectWithDisk() store.Detected {
	d := n.detect()
	n.mu.Lock()
	d.WorkBytes, d.RepoBytes = n.workBytes, n.repoBytes
	if n.browserTried {
		d.BrowserTried, d.Browser, d.BrowserError = true, n.browserError == "", n.browserError
	}
	usage := n.resources
	n.mu.Unlock()
	usage.MemoryBytes = usedMemory()
	d.Resources = &usage
	if free := diskFree(n.Dir); free >= 0 {
		d.DiskFreeBytes = &free
	}
	n.updateStatus(&d)
	return d
}

func (n *Node) hello(ctx context.Context) error {
	var out store.HelloReply
	pending := processes.Pending(n.Dir)
	// Capture the receipt before the figures, so an in-flight pass can never
	// acknowledge completion with a pre-cleanup snapshot.
	n.mu.Lock()
	result := n.cleanupResult
	n.mu.Unlock()
	hello := map[string]any{
		"cleanupResult": result,
		"version":       n.Version, "detected": n.detectWithDisk(), "running": n.runningIDs(),
		"work": n.workDirs(), "branchTasks": n.branchTasks(ctx),
	}
	if len(pending) > 0 {
		tasks := make([]string, 0, len(pending))
		for task := range pending {
			tasks = append(tasks, task)
		}
		hello["processTasks"] = tasks
	}
	code, err := n.call(ctx, "POST", "/hello", hello, &out)
	if code == http.StatusUnauthorized {
		return ErrRemoved
	}
	if err != nil {
		return err
	}
	n.setSlots(out.Slots)
	n.mu.Lock()
	n.heavyRuns = out.HeavyRuns
	n.mu.Unlock()
	n.planUpdate(out.Update)
	n.mu.Lock()
	changed := !equalDefs(n.custom, out.Engines)
	n.custom = out.Engines
	n.mu.Unlock()
	if changed {
		// Report the new engines' availability now rather than at the next hello.
		if _, err := n.call(ctx, "POST", "/hello", map[string]any{"version": n.Version, "detected": n.detectWithDisk(), "running": n.runningIDs()}, nil); err != nil {
			n.Log.Printf("hello: %v", err)
		}
	}
	n.mu.Lock()
	for _, id := range out.Kill {
		if cancel, ok := n.running[id]; ok {
			n.Log.Printf("control plane gave up on %s; stopping it", id)
			cancel()
		}
	}
	n.mu.Unlock()
	// Run waits for these too: a check still writing under the space directory (its temporary
	// directory, a repository clone) once the node has stopped would race whoever removes it.
	for _, w := range out.Knowledge {
		n.wg.Go(func() { n.syncKnowledge(ctx, w) })
	}
	for _, w := range out.SiteAudits {
		n.wg.Go(func() { n.siteAudit(ctx, w) })
	}
	for _, w := range out.Usecases {
		n.wg.Go(func() { n.replayUsecases(ctx, w) })
	}
	for _, w := range out.Checks {
		n.wg.Go(func() { n.checkProject(ctx, w) })
	}
	if len(out.Targets) > 0 {
		n.wg.Go(func() { n.watchTargets(ctx, out.Targets) })
	}
	if len(out.Probes) > 0 {
		n.probeEngines(ctx, out.Probes)
	}
	if out.CleanupID != "" {
		n.wg.Add(1) // Run waits for it, so nothing is still deleting once the node has stopped
		go func() {
			defer n.wg.Done()
			pass := &cleanupPass{Node: n}
			pass.housekeepWithReport(ctx, out.Cleanup, out.CleanupID, func() {
				for task, count := range pending.Reap(out.ProcessStates) {
					pass.record(task, store.CleanupTotals{Processes: count})
				}
			})
		}()
	}
	return nil
}

func equalDefs(a, b []engine.CustomDef) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}

// HelloEvery is how often a space says hello (reports what it can do and picks up checks).
var HelloEvery = 30 * time.Second

// UpdateCheckEvery is how often an idle worker and the main loop look again while an update waits.
var UpdateCheckEvery = 2 * time.Second

// Run serves until ctx ends with workers for regular and merge slots and a periodic hello.
func (n *Node) Run(ctx context.Context) error {
	if n.HTTP == nil {
		n.HTTP = &http.Client{Timeout: 60 * time.Second}
	}
	if n.Log == nil {
		n.Log = log.Default()
	}
	n.running = map[string]context.CancelFunc{}
	n.reportReady = make(chan struct{}, 1)
	n.gone = make(chan struct{})
	ctx, stop := context.WithCancel(ctx)
	defer stop()
	n.mu.Lock()
	n.workers, n.runCtx = map[int]bool{}, ctx
	if n.slots == 0 {
		n.slots = max(1, n.Cfg.Slots)
	}
	n.mu.Unlock()
	if err := n.hello(ctx); errors.Is(err, ErrRemoved) {
		return err
	} else if err != nil {
		return fmt.Errorf("cannot reach the control plane: %w", err)
	}
	n.Log.Printf("space %s connected to %s (%d slot(s))", n.Cfg.SpaceID, n.Cfg.Server, n.Slots())
	n.ensureWorkers()
	wg := &n.wg
	wg.Go(func() { n.patrolLoop(ctx) })
	wg.Go(func() { n.browserLoop(ctx) })
	tick := time.NewTicker(HelloEvery)
	defer tick.Stop()
	updateTick := time.NewTicker(UpdateCheckEvery) // while an update waits, notice soon that the runs finished
	defer updateTick.Stop()
	for {
		report := true
		select {
		case <-ctx.Done():
			wg.Wait()
			return nil
		case <-n.gone:
			stop()
			wg.Wait()
			return ErrRemoved
		case <-tick.C:
		case <-n.reportReady:
		case <-updateTick.C:
			report = false
		}
		if report {
			err := n.hello(ctx)
			if errors.Is(err, ErrRemoved) {
				stop()
				wg.Wait()
				return err
			}
			if err != nil && ctx.Err() == nil {
				n.Log.Printf("hello: %v", err)
			}
		}
		if errors.Is(n.tryUpdate(ctx), ErrRestart) {
			stop()
			wg.Wait()
			return ErrRestart
		}
	}
}

// Slots returns the configured number of regular slots.
func (n *Node) Slots() int {
	n.mu.Lock()
	defer n.mu.Unlock()
	return n.slots
}

// setSlots applies the slot count from the control plane: more workers start at once; extra ones stop
// after the run they are on.
func (n *Node) setSlots(slots int) {
	if slots < 1 {
		return
	}
	n.mu.Lock()
	changed := n.slots != 0 && n.slots != slots
	n.slots = slots
	n.mu.Unlock()
	if changed {
		n.Log.Printf("slots: %d", slots)
	}
	n.ensureWorkers()
}

// ensureWorkers starts a worker for every slot that has none (after Run has started).
func (n *Node) ensureWorkers() {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.workers == nil || n.runCtx == nil || n.runCtx.Err() != nil {
		return
	}
	for i := 0; i < n.slots+store.MergeSlotsPerSpace; i++ {
		if n.workers[i] {
			continue
		}
		n.workers[i] = true
		n.wg.Add(1)
		go func(i int) {
			defer n.wg.Done()
			n.worker(n.runCtx, i)
		}(i)
	}
}

// keepWorking: worker i stops when the slots went below it.
func (n *Node) keepWorking(i int) bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	if i < n.slots+store.MergeSlotsPerSpace {
		return true
	}
	delete(n.workers, i)
	return false
}

func (n *Node) worker(ctx context.Context, i int) {
	backoff := time.Second
	for ctx.Err() == nil && n.keepWorking(i) {
		if !n.startRun() {
			sleep(ctx, UpdateCheckEvery) // an update waits for the runs to finish: take no new one
			continue
		}
		code, err := n.nextRun(ctx)
		if code == http.StatusUnauthorized {
			n.goneOnce.Do(func() { close(n.gone) })
			return
		}
		if err != nil {
			if ctx.Err() != nil {
				return
			}
			n.Log.Printf("next: %v (retrying in %v)", err, backoff)
			sleep(ctx, backoff)
			backoff = min(backoff*2, time.Minute)
			continue
		}
		backoff = time.Second
	}
}

// nextRun asks for a run (a long poll) and runs it, between startRun and endRun.
func (n *Node) nextRun(ctx context.Context) (int, error) {
	defer n.endRun()
	var reply struct {
		store.RunSpec
		ReportNow bool `json:"reportNow"`
	}
	code, err := n.call(ctx, "POST", "/next", nil, &reply)
	if err == nil && reply.ReportNow {
		n.requestReport()
	}
	spec := reply.RunSpec
	if err != nil || code == http.StatusNoContent || spec.RunID == "" {
		return code, err // long poll ended with nothing to do
	}
	n.execute(ctx, spec)
	return code, nil
}

func sleep(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}
