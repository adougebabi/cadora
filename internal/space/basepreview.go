package space

import (
	"context"
	"errors"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"cadora/internal/store"
)

// The "before" preview for visual evidence (2026-12-23: judge was the longest verify phase, 6 min on average
// over 145 runs). The verify bot used to export the target branch with git archive, install and build it
// itself, every task and every round, just to screenshot the page before the change. The space now builds
// the recipe's site service (the one with `site:`, e.g. the mock web build) once per target commit, keeps the
// static build, and serves it on a local port for the run: BEFORE_URL. The name must not start with BASE_URL:
// those are the services under test, and a "before" image taken there is refused (visualURL).

// beforeURLEnv names the address of the before preview in the verify bot's environment.
const beforeURLEnv = "BEFORE_URL"

// basePreviewsKept is how many target commits' builds stay on disk.
const basePreviewsKept = 3

var basePreviewLocks sync.Map // target commit -> *sync.Mutex

func (n *Node) basePreviewRoot() string { return filepath.Join(n.Dir, "space", "base-preview") }

// basePreview returns the address of the target branch's site build, building it first when this target commit
// has none yet, and stop to call when the run is done. "" when the recipe has no site service or the build
// failed: the verify bot then builds the before version itself, as before.
func (n *Node) basePreview(ctx context.Context, spec store.RunSpec, r *Recipe, rep *reporter) (string, func()) {
	nothing := func() {}
	var svc *Service
	for i := range r.Services {
		if strings.TrimSpace(r.Services[i].Site) != "" {
			svc = &r.Services[i]
			break
		}
	}
	if svc == nil {
		return "", nothing
	}
	bare := filepath.Join(n.reposRoot(), store.RepoCacheName(spec.Repo.URL))
	sha := strings.TrimSpace(gitOr(ctx, bare, "rev-parse", "origin/"+spec.Repo.Target))
	if len(sha) < 12 {
		return "", nothing
	}
	dir := filepath.Join(n.basePreviewRoot(), sha[:16])
	lock, _ := basePreviewLocks.LoadOrStore(sha, &sync.Mutex{})
	lock.(*sync.Mutex).Lock()
	if _, err := os.Stat(filepath.Join(dir, ".ok")); err != nil {
		rep.activity("构建改动前的预览（目标分支 " + sha[:7] + "，同一个 commit 只构建一次）")
		if err := n.buildBasePreview(ctx, bare, sha, r, *svc, dir, rep); err != nil {
			lock.(*sync.Mutex).Unlock()
			rep.log("改动前的预览没构建出来，交给验收 bot 自己构建：" + err.Error())
			return "", nothing
		}
		n.pruneBasePreviews(dir)
	} else {
		rep.log("改动前的预览沿用目标分支 " + sha[:7] + " 已构建好的版本")
	}
	lock.(*sync.Mutex).Unlock()
	url, stop, err := serveStatic(dir)
	if err != nil {
		rep.log("改动前的预览起不来：" + err.Error())
		return "", nothing
	}
	return url, stop
}

// buildBasePreview runs the recipe's setup and site service on a worktree of the target commit and keeps the
// static build it leaves (svc.Site) in dir.
func (n *Node) buildBasePreview(ctx context.Context, bare, sha string, r *Recipe, svc Service, dir string, rep *reporter) error {
	work := dir + ".work"
	lock := n.repoLock(bare)
	lock.Lock()
	os.RemoveAll(work)
	_, err := git(ctx, bare, "worktree", "add", "-q", "-f", "--detach", work, sha)
	lock.Unlock()
	if err != nil {
		return err
	}
	defer func() {
		lock.Lock()
		git(context.WithoutCancel(ctx), bare, "worktree", "remove", "--force", work)
		lock.Unlock()
		os.RemoveAll(work)
	}()
	env, broken := startEnv(ctx, work, &Recipe{Setup: r.Setup, Services: []Service{svc}}, rep)
	env.stop()
	if broken != nil {
		return errors.New(broken.Summary)
	}
	site := filepath.Join(work, filepath.Clean(svc.Site))
	if st, err := os.Stat(filepath.Join(site, "index.html")); err != nil || st.IsDir() {
		return errors.New(svc.Site + " 里没有 index.html")
	}
	os.RemoveAll(dir)
	if err := os.MkdirAll(filepath.Dir(dir), 0o700); err != nil {
		return err
	}
	if out, err := exec.CommandContext(ctx, "cp", "-R", site, dir).CombinedOutput(); err != nil {
		os.RemoveAll(dir)
		return errors.New(strings.TrimSpace(string(out)) + " " + err.Error())
	}
	return os.WriteFile(filepath.Join(dir, ".ok"), []byte(sha+"\n"), 0o600)
}

// pruneBasePreviews keeps the newest basePreviewsKept builds (and the one just made).
func (n *Node) pruneBasePreviews(keep string) {
	entries, err := os.ReadDir(n.basePreviewRoot())
	if err != nil {
		return
	}
	type built struct {
		path string
		at   time.Time
	}
	var all []built
	for _, e := range entries {
		if !e.IsDir() || strings.HasSuffix(e.Name(), ".work") {
			continue
		}
		p := filepath.Join(n.basePreviewRoot(), e.Name())
		if st, err := os.Stat(filepath.Join(p, ".ok")); err == nil {
			all = append(all, built{p, st.ModTime()})
		}
	}
	sort.Slice(all, func(i, j int) bool { return all[i].at.After(all[j].at) })
	for i, b := range all {
		if i >= basePreviewsKept && b.path != keep {
			os.RemoveAll(b.path)
		}
	}
}

// serveStatic serves a single-page app's static build on a free local port: files as they are, anything else
// (client-side routes) gets index.html.
func serveStatic(dir string) (string, func(), error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", nil, err
	}
	files := http.FileServer(http.Dir(dir))
	srv := &http.Server{ReadHeaderTimeout: 10 * time.Second, Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := filepath.Join(dir, filepath.Clean("/"+r.URL.Path))
		if st, err := os.Stat(p); r.URL.Path != "/" && (err != nil || st.IsDir()) {
			http.ServeFile(w, r, filepath.Join(dir, "index.html"))
			return
		}
		files.ServeHTTP(w, r)
	})}
	go srv.Serve(ln)
	url := "http://127.0.0.1:" + strconv.Itoa(ln.Addr().(*net.TCPAddr).Port)
	return url, func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		srv.Shutdown(ctx)
	}, nil
}
