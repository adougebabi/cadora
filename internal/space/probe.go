package space

import (
	"context"
	"os"
	"time"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// ProbeTimeout bounds one engine probe: a usable engine answers a one-line prompt well within it.
const ProbeTimeout = 2 * time.Minute

// probePrompt is all a probe asks: whether the engine (for this bot's model) answers at all.
const probePrompt = "Reply with the single word OK. Do not run any command or touch any file."

// probeEngines tries each paused engine the control plane hands over (T-303), one run per account at a
// time, and reports what it found. It never touches a repository: it runs in an empty temporary directory,
// read-only, one turn.
func (n *Node) probeEngines(ctx context.Context, probes []store.EngineProbe) {
	for _, p := range probes {
		key := "probe:" + p.Engine
		n.mu.Lock()
		if n.syncing == nil {
			n.syncing = map[string]bool{}
		}
		busy := n.syncing[key]
		n.syncing[key] = true
		n.mu.Unlock()
		if busy {
			continue
		}
		n.wg.Add(1) // Run waits for it: the probe works in the space's temporary directory
		go func(p store.EngineProbe) {
			defer n.wg.Done()
			defer func() {
				n.mu.Lock()
				delete(n.syncing, key)
				n.mu.Unlock()
			}()
			res := n.probe(ctx, p)
			if ctx.Err() != nil {
				return
			}
			if _, err := n.call(ctx, "POST", "/probe", res, nil); err != nil {
				n.Log.Printf("report probe of %s: %v", p.Engine, err)
			}
		}(p)
	}
}

func (n *Node) probe(parent context.Context, p store.EngineProbe) store.ProbeResult {
	out := store.ProbeResult{BotID: p.BotID, Engine: p.Engine}
	spec := store.RunSpec{Engine: store.EngineSpec{Key: p.Key, Model: p.Model, Custom: p.Custom}}
	eng, ok := n.engineFor(spec)
	if !ok {
		out.Summary = p.Engine + " 在这台机器上不可用"
		return out
	}
	dir, err := os.MkdirTemp(n.tempDir(), "cadora-probe-*")
	if err != nil {
		out.Summary = "探测目录建不了：" + err.Error()
		return out
	}
	defer os.RemoveAll(dir)
	ctx, cancel := context.WithTimeout(parent, ProbeTimeout)
	defer cancel()
	events := make(chan engine.Event, 64)
	go func() {
		for range events {
		}
	}()
	res, err := eng.Run(ctx, engine.Invocation{Dir: dir, Prompt: probePrompt, Model: p.Model, ReadOnly: true, OutDir: dir,
		Limits: engine.Limits{MaxMinutes: int(ProbeTimeout.Minutes()), MaxTurns: 1}}, events)
	close(events)
	out.Summary = res.Summary
	switch {
	case res.QuotaHit:
		out.QuotaHit, out.Quota = true, res.Quota
		if !res.ResetAt.IsZero() {
			out.ResetAt = res.ResetAt.UnixMilli()
		}
	case err == nil && res.OK && ctx.Err() == nil:
		out.OK = true
	case err != nil && out.Summary == "":
		out.Summary = err.Error()
	case ctx.Err() != nil:
		out.Summary = "探测超时"
	}
	return out
}
