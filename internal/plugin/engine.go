package plugin

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"os/exec"
	"path/filepath"
	"strings"
	"sync"
	"time"

	"cadora/internal/engine"
	"cadora/internal/processes"
)

// Engine adapts an engine plugin to engine.Engine. Each run starts a fresh plugin process, so a crash only
// fails that run and there is nothing to restart.
//
// Protocol (method names never carry the product name):
//
//	→ initialize {protocol, config}            ← {protocol, name}
//	→ engine.detect {}                         ← {available, reason?}
//	→ engine.start {dir, prompt, model, command, env, limits}
//	← engine.event {kind: log|activity|usage|quota, text?, usage?, resetAt?}   (notifications, any number)
//	← result of engine.start: {ok, summary, quotaHit, resetAt?, quota?: {account, window, remaining, limit, unit, raw, source}, usage?}
//	→ engine.cancel {}                         (notification, on timeout or cancel)
//	→ shutdown {}
type Engine struct {
	Dir      string
	Manifest *Manifest
	Config   map[string]any
}

func (e *Engine) Info() engine.Info {
	return engine.Info{Key: e.Manifest.Engine.Key, Label: e.Manifest.Engine.Label, Binary: e.Manifest.Name}
}

type session struct {
	process *processes.Process
	closed  chan struct{}
	c       *conn
	stderr  *strings.Builder
}

func (e *Engine) start(ctx context.Context) (*session, error) {
	bin := e.Manifest.Command[0]
	if !filepath.IsAbs(bin) && strings.ContainsRune(bin, '/') {
		bin = filepath.Join(e.Dir, bin)
	}
	cmd := exec.Command(bin, e.Manifest.Command[1:]...)
	cmd.Dir = e.Dir
	cmd.Env = environ(e.Manifest.Permissions)
	cmd.WaitDelay = 2 * time.Second
	stdin, err := cmd.StdinPipe()
	if err != nil {
		return nil, err
	}
	stdout, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	var stderr strings.Builder
	cmd.Stderr = &limitedWriter{b: &stderr, max: 4096}
	process, err := processes.Start(ctx, cmd)
	if err != nil {
		return nil, fmt.Errorf("start plugin %s: %w", e.Manifest.Name, err)
	}
	s := &session{process: process, closed: make(chan struct{}), c: &conn{w: stdin, r: bufio.NewReaderSize(stdout, 64<<10)}, stderr: &stderr}
	go func() {
		select {
		case <-ctx.Done():
			process.Stop("plugin-canceled")
		case <-s.closed:
		}
	}()
	// Handshake: the plugin must speak our protocol version.
	if _, err := s.c.call("initialize", map[string]any{"protocol": Protocol, "config": e.Config}); err != nil {
		s.close()
		return nil, err
	}
	m, err := s.c.read()
	if err != nil {
		s.close()
		return nil, fmt.Errorf("plugin %s did not answer initialize: %v %s", e.Manifest.Name, err, stderr.String())
	}
	if m.Error != nil {
		s.close()
		return nil, m.Error
	}
	var hello struct {
		Protocol int `json:"protocol"`
	}
	json.Unmarshal(m.Result, &hello)
	if hello.Protocol != Protocol {
		s.close()
		return nil, fmt.Errorf("plugin %s answered protocol %d; this version supports %d", e.Manifest.Name, hello.Protocol, Protocol)
	}
	return s, nil
}

func (s *session) close() {
	_ = s.c.notify("shutdown", map[string]any{})
	go func() { s.process.Wait(); close(s.closed) }()
	select {
	case <-s.closed:
	case <-time.After(3 * time.Second):
		s.process.Stop("plugin-shutdown")
		<-s.closed
	}
}

// Available asks the plugin whether it can run here (its CLI installed, logged in, …).
func (e *Engine) Available() bool {
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	s, err := e.start(ctx)
	if err != nil {
		return false
	}
	defer s.close()
	if _, err := s.c.call("engine.detect", map[string]any{}); err != nil {
		return false
	}
	m, err := s.c.read()
	if err != nil || m.Error != nil {
		return false
	}
	var out struct {
		Available bool `json:"available"`
	}
	json.Unmarshal(m.Result, &out)
	return out.Available
}

func (e *Engine) Run(ctx context.Context, inv engine.Invocation, events chan<- engine.Event) (engine.Result, error) {
	s, err := e.start(ctx)
	if err != nil {
		return engine.Result{}, err
	}
	defer s.close()
	id, err := s.c.call("engine.start", map[string]any{"dir": inv.Dir, "prompt": inv.Prompt, "model": inv.Model, "command": inv.Command, "env": inv.Env,
		"limits": map[string]int{"maxMinutes": inv.Limits.MaxMinutes, "maxTurns": inv.Limits.MaxTurns}})
	if err != nil {
		return engine.Result{}, err
	}
	var once sync.Once
	stop := make(chan struct{})
	defer close(stop)
	go func() {
		select {
		case <-ctx.Done():
			once.Do(func() { s.c.notify("engine.cancel", map[string]any{}) })
		case <-stop:
		}
	}()
	for {
		m, err := s.c.read()
		if err != nil {
			if ctx.Err() != nil {
				return engine.Result{}, ctx.Err()
			}
			return engine.Result{}, fmt.Errorf("plugin %s stopped: %v %s", e.Manifest.Name, err, s.stderr.String())
		}
		if m.Method == "engine.event" {
			var ev struct {
				Kind    string        `json:"kind"`
				Text    string        `json:"text"`
				ResetAt int64         `json:"resetAt"`
				Usage   *engine.Usage `json:"usage"`
			}
			if json.Unmarshal(m.Params, &ev) == nil && events != nil {
				out := engine.Event{Kind: ev.Kind, Text: ev.Text, Usage: ev.Usage}
				if ev.ResetAt > 0 {
					out.ResetAt = time.UnixMilli(ev.ResetAt)
				}
				events <- out
			}
			continue
		}
		if m.ID == nil || *m.ID != id {
			continue
		}
		if m.Error != nil {
			return engine.Result{}, m.Error
		}
		var r struct {
			OK       bool                `json:"ok"`
			Summary  string              `json:"summary"`
			Quota    *engine.QuotaReport `json:"quota"`
			QuotaHit bool                `json:"quotaHit"`
			ResetAt  int64               `json:"resetAt"`
			Usage    engine.Usage        `json:"usage"`
		}
		if err := json.Unmarshal(m.Result, &r); err != nil {
			return engine.Result{}, fmt.Errorf("plugin %s: unreadable result: %v", e.Manifest.Name, err)
		}
		res := engine.Result{OK: r.OK, Summary: r.Summary, Quota: r.Quota, QuotaHit: r.QuotaHit, Usage: r.Usage}
		if r.ResetAt > 0 {
			res.ResetAt = time.UnixMilli(r.ResetAt)
		}
		return res, nil
	}
}

type limitedWriter struct {
	b   *strings.Builder
	max int
}

func (w *limitedWriter) Write(p []byte) (int, error) {
	if room := w.max - w.b.Len(); room > 0 {
		if len(p) > room {
			w.b.Write(p[:room])
		} else {
			w.b.Write(p)
		}
	}
	return len(p), nil
}

// RegisterEngines loads the engine plugins installed under dataDir into the engine registry.
func RegisterEngines(dataDir string) ([]string, []error) {
	plugins, errs := Installed(dataDir)
	var keys []string
	for _, p := range plugins {
		if p.Manifest.Slot == "engine" && p.Manifest.Side == "space" {
			engine.Register(&Engine{Dir: p.Dir, Manifest: p.Manifest})
			keys = append(keys, p.Manifest.Engine.Key)
		}
	}
	return keys, errs
}
