package space

import (
	"context"
	"io"
	"log"
	"testing"
	"time"

	"cadora/internal/engine"
	"cadora/internal/store"
)

// stallingEngine reports running out of quota, then sits waiting for the limit to pass (as a CLI that
// retries in place would), holding the run until it is stopped.
type stallingEngine struct{ stopped chan struct{} }

func (stallingEngine) Info() engine.Info { return engine.Info{} }
func (stallingEngine) Available() bool   { return true }
func (e stallingEngine) Run(ctx context.Context, inv engine.Invocation, events chan<- engine.Event) (engine.Result, error) {
	events <- engine.Event{Kind: "log", Text: "working"}
	events <- engine.Event{Kind: "quota", Text: "rate limit rejected", ResetAt: time.Unix(1_900_000_000, 0)}
	select {
	case <-ctx.Done():
		close(e.stopped)
		return engine.Result{}, ctx.Err() // some engines return nothing on a canceled context
	case <-time.After(10 * time.Second):
		return engine.Result{OK: true}, nil
	}
}

// T-240: the first quota event stops the engine at once and the run ends as a quota stop, so the slot is
// freed without waiting for the engine to give up; the event goes to the control plane too.
func TestQuotaEventStopsEngine(t *testing.T) {
	n := &Node{Dir: t.TempDir(), Log: log.New(io.Discard, "", 0)}
	rep := newReporter(n, "R-1", nil)
	eng := stallingEngine{stopped: make(chan struct{})}
	start := time.Now()
	res, reset, err := n.runEngine(context.Background(), eng, store.RunSpec{RunID: "R-1"}, t.TempDir(), "brief", nil, rep)
	if time.Since(start) > 5*time.Second {
		t.Fatal("the engine was left waiting for the quota")
	}
	select {
	case <-eng.stopped:
	default:
		t.Fatal("the engine was not stopped")
	}
	if err != nil || !res.QuotaHit || res.OK || reset.IsZero() || res.ResetAt.IsZero() || res.Summary == "" {
		t.Fatalf("not a quota stop: err=%v res=%+v reset=%v", err, res, reset)
	}
	if res.Quota == nil || res.Quota.Raw != "rate limit rejected" {
		t.Fatalf("quota evidence lost: %+v", res.Quota)
	}
	var sent bool
	for _, e := range rep.buf {
		sent = sent || (e.Kind == "quota" && e.ResetAt == 1_900_000_000_000)
	}
	if !sent {
		t.Fatalf("quota event not relayed: %+v", rep.buf)
	}
}
