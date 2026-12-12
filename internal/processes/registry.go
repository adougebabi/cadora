// Package processes tracks the independent process groups launched by a space.
package processes

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"syscall"
)

type owner struct{ root, task string }
type contextKey struct{}

func WithTask(ctx context.Context, dir, task string) context.Context {
	if task == "" {
		return ctx
	}
	return context.WithValue(ctx, contextKey{}, owner{filepath.Join(dir, "space", "runs"), task})
}

type entry struct {
	Task    string `json:"taskId"`
	PID     int    `json:"pid"`
	Parent  int    `json:"ppid"`
	Command string `json:"command"`
	Leader  int    `json:"leader"`
	Birth   string `json:"birth,omitempty"`
	Token   string `json:"token"`
}

// One node owns the space. Serialize read/modify/rename, never the grace period.
var mu sync.Mutex

func (o owner) update(change func([]entry) []entry) error {
	mu.Lock()
	defer mu.Unlock()
	if !filepath.IsLocal(o.task) || filepath.Base(o.task) != o.task || o.task == "." {
		return fmt.Errorf("invalid task %q", o.task)
	}
	dir := filepath.Join(o.root, o.task)
	file := filepath.Join(dir, "processes.json")
	data, err := os.ReadFile(file)
	var rows []entry
	if err == nil {
		if err = json.Unmarshal(data, &rows); err != nil {
			return err
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	rows = change(rows)
	if len(rows) == 0 {
		if err := os.Remove(file); !errors.Is(err, os.ErrNotExist) {
			return err
		}
		return nil
	}
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	data, err = json.MarshalIndent(rows, "", "  ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(dir, ".processes-*")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	_, err = tmp.Write(data)
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		return err
	}
	return os.Rename(tmp.Name(), file)
}

type Process struct {
	owner
	cmd    *exec.Cmd
	record entry
	known  []entry
}

const marker = "CADORA_PROCESS_ID="

// Start gives every launch a fresh marker. It follows children even if a browser
// creates its own session or the shell exits before the next hello.
func Start(ctx context.Context, cmd *exec.Cmd) (*Process, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	o, _ := ctx.Value(contextKey{}).(owner)
	p := &Process{owner: o, cmd: cmd}
	cmd.SysProcAttr = &syscall.SysProcAttr{Setpgid: true}
	if o.task != "" {
		cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
		p.record = entry{Task: o.task, Parent: os.Getpid(), Command: strings.Join(cmd.Args, " "), Token: rand.Text()}
		cmd.Env = append(cmd.Environ(), marker+p.record.Token)
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	p.record.PID = cmd.Process.Pid
	if o.task != "" {
		p.record.Leader = p.record.PID
		identify(&p.record)
		p.known = []entry{p.record}
		if err := o.update(func(rows []entry) []entry { return append(rows, p.record) }); err != nil {
			log.Printf("cleanup task=%s pid=%d reason=registration-failed signal=KILL", o.task, p.record.PID)
			_ = syscall.Kill(-p.record.PID, syscall.SIGKILL)
			_ = cmd.Wait()
			return nil, err
		}
	}
	return p, nil
}

func (p *Process) Wait() error {
	err := p.cmd.Wait()
	if p.task != "" {
		// Replace the exited leader with any surviving descendants.
		if e := p.refresh(true); e != nil {
			log.Printf("refresh processes %s: %v", p.task, e)
		}
	}
	return err
}

func (p *Process) refresh(justExited bool) error {
	return p.update(func(rows []entry) []entry {
		var out []entry
		var known []entry
		for _, r := range rows {
			if r.Token == p.record.Token && r.Task == p.task {
				known = append(known, r)
			} else {
				out = append(out, r)
			}
		}
		if len(known) > 0 {
			live, err := members(p.record, known, justExited)
			if err != nil {
				log.Printf("scan processes: %v", err)
				return rows
			}
			out = append(out, live...)
		}
		return out
	})
}

// Snapshot binds each heartbeat to the launches already present when sent.
// A delayed reply must never clean a later retry of the same task.
type Snapshot map[string][]*Process

func Pending(dir string) Snapshot {
	root := filepath.Join(dir, "space", "runs")
	dirs, err := os.ReadDir(root)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		log.Printf("process registry: %v", err)
	}
	result := Snapshot{}
	for _, d := range dirs {
		if !d.IsDir() {
			continue
		}
		o := owner{root, d.Name()}
		data, err := os.ReadFile(filepath.Join(root, o.task, "processes.json"))
		if errors.Is(err, os.ErrNotExist) {
			continue
		}
		var rows []entry
		if err == nil {
			err = json.Unmarshal(data, &rows)
		}
		if err != nil {
			log.Printf("process registry %s: %v", o.task, err)
			continue
		}
		seen := map[string]*Process{}
		for _, r := range rows {
			if r.Task == o.task && r.PID > 1 && r.Token != "" && r.Leader > 1 {
				if seen[r.Token] == nil {
					seen[r.Token] = &Process{owner: o, record: r}
					result[o.task] = append(result[o.task], seen[r.Token])
				}
				seen[r.Token].known = append(seen[r.Token].known, r)
			}
		}
	}
	return result
}

func (p *Process) Tracked() bool { return p.task != "" }
