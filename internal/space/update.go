package space

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"cadora/internal/store"
)

// Self-update: the control plane offers its own version of the program in the hello reply. The space stops
// taking new runs, lets the ones it has finish, downloads and checks the new binary, puts it in place of
// its own, and Run returns ErrRestart so the command starts the new program in the same process.

// ErrRestart: the program was replaced; start it again (Restart) to run the new version.
var ErrRestart = errors.New("updated; restarting")

// UpdateRetryAfter is how long a version that failed to install is not tried again.
var UpdateRetryAfter = time.Hour

// features are what this program supports, reported in hello (store.Detected.Features).
var features = []string{store.FeatureAutoUpdate, store.FeatureDesignCode, store.FeatureResolve, store.FeatureInvestigate, store.FeatureJourney, store.FeatureUsecase, store.FeatureSync, store.FeatureProbe, store.FeaturePlan, store.FeatureSiteAudit}

type updateState struct {
	pending  *store.SpaceUpdate // waiting for the runs to finish
	err      string             // why the last try failed (shown on the Spaces page)
	failed   string             // the version that failed
	failedAt time.Time
	busy     int // workers between asking for a run and finishing it
}

// planUpdate takes the offer from a hello reply.
func (n *Node) planUpdate(u *store.SpaceUpdate) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.NoAutoUpdate || u == nil || u.Version == n.Version || u.Build == "" || u.Build == n.Build || u.URL == "" {
		n.upd.pending = nil
		return
	}
	if u.Version == n.upd.failed && time.Since(n.upd.failedAt) < UpdateRetryAfter {
		return
	}
	if n.upd.pending == nil || n.upd.pending.Version != u.Version {
		n.Log.Printf("control plane offers %s (space build %s, this space: %s, %s): updating once the current runs finish", u.Version, u.Build, n.Version, n.Build)
	}
	n.upd.pending = u
}

// startRun is called by a worker before it asks for a run; false while an update is waiting, so no new
// run starts. Every true is matched by endRun.
func (n *Node) startRun() bool {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.upd.pending != nil {
		return false
	}
	n.upd.busy++
	return true
}

func (n *Node) endRun() {
	n.mu.Lock()
	n.upd.busy--
	n.mu.Unlock()
}

// readyToUpdate: an update is waiting and no worker is asking for or running a run.
func (n *Node) readyToUpdate() *store.SpaceUpdate {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.upd.pending == nil || n.upd.busy > 0 {
		return nil
	}
	return n.upd.pending
}

// updateStatus is what hello reports about updating.
func (n *Node) updateStatus(d *store.Detected) {
	n.mu.Lock()
	defer n.mu.Unlock()
	d.Features = features
	d.Revision, d.Build = store.SpaceRevision, n.Build
	d.AutoUpdate = !n.NoAutoUpdate
	if n.upd.pending != nil {
		d.Updating = n.upd.pending.Version
	}
	d.UpdateError = n.upd.err
}

// tryUpdate installs the waiting update when the space is idle. It returns ErrRestart once the new
// program is in place; a failure is remembered and that version is left alone for UpdateRetryAfter.
func (n *Node) tryUpdate(ctx context.Context) error {
	u := n.readyToUpdate()
	if u == nil {
		return nil
	}
	n.Log.Printf("updating to %s", u.Version)
	err := n.install(ctx, u)
	n.mu.Lock()
	n.upd.pending = nil
	if err != nil {
		n.upd.err = fmt.Sprintf("更新到 %s 失败：%v", u.Version, err)
		n.upd.failed, n.upd.failedAt = u.Version, time.Now()
	} else {
		n.upd.err = ""
	}
	n.mu.Unlock()
	if err != nil {
		n.Log.Printf("update to %s failed: %v (trying again in %v)", u.Version, err, UpdateRetryAfter)
		return nil
	}
	n.Log.Printf("installed %s; restarting", u.Version)
	return ErrRestart
}

// install downloads the binary, checks its size, SHA-256 and version, and moves it over this program.
func (n *Node) install(ctx context.Context, u *store.SpaceUpdate) error {
	exe := n.Executable
	if exe == "" {
		var err error
		if exe, err = os.Executable(); err != nil {
			return err
		}
		if exe, err = filepath.EvalSymlinks(exe); err != nil {
			return err
		}
	}
	tmp := filepath.Join(filepath.Dir(exe), ".cadora.update."+strconv.Itoa(os.Getpid()))
	defer os.Remove(tmp)
	f, err := os.OpenFile(tmp, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return fmt.Errorf("程序所在目录不能写（%v）", err)
	}
	dctx, cancel := context.WithTimeout(ctx, 10*time.Minute)
	defer cancel()
	req, err := http.NewRequestWithContext(dctx, "GET", n.Cfg.Server+u.URL, nil)
	if err != nil {
		f.Close()
		return err
	}
	res, err := (&http.Client{}).Do(req)
	if err != nil {
		f.Close()
		return fmt.Errorf("下载失败：%v", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		f.Close()
		return fmt.Errorf("下载失败：%s", res.Status)
	}
	h := sha256.New()
	size, err := io.Copy(io.MultiWriter(f, h), io.LimitReader(res.Body, 512<<20))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return fmt.Errorf("下载失败：%v", err)
	}
	if u.Size > 0 && size != u.Size {
		return fmt.Errorf("下载不完整（%d / %d 字节）", size, u.Size)
	}
	if u.SHA256 != "" && !strings.EqualFold(hex.EncodeToString(h.Sum(nil)), u.SHA256) {
		return errors.New("校验和不对")
	}
	vctx, vcancel := context.WithTimeout(ctx, 30*time.Second)
	defer vcancel()
	out, err := exec.CommandContext(vctx, tmp, "version").Output()
	if err != nil {
		return fmt.Errorf("新程序运行不了：%v", err)
	}
	if got := strings.TrimSpace(string(out)); !strings.HasSuffix(got, " "+u.Version) {
		return fmt.Errorf("下载到的程序是 %q，不是 %s", got, u.Version)
	}
	if err := os.Rename(tmp, exe); err != nil {
		return fmt.Errorf("替换程序失败：%v", err)
	}
	return nil
}
