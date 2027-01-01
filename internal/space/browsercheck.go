package space

import (
	"context"
	"time"

	"cadora/internal/store"
)

// The browser self-check. hasBrowser only sees that a browser is installed; one that is installed and does
// not start used to be found by task after task, each reporting a broken environment. The space now really
// takes a screenshot, on its own, and says the result in every hello: while it fails, runs that need a
// browser are not handed to this space (store.browserBroken).

const (
	browserEvery = time.Hour
	browserRetry = 10 * time.Minute // while it is broken
	browserAgain = 2 * time.Minute  // before believing a first failure: a busy machine can time out once
)

func (n *Node) browserLoop(ctx context.Context) {
	for {
		wait := browserRetry
		n.mu.Lock()
		tried := n.browserTried
		n.mu.Unlock()
		if tried || hasBrowser() { // nothing is installed for a space that never needed a browser
			if n.checkBrowser(ctx, n.browserItem, browserAgain) {
				wait = browserEvery
			}
		}
		if !sleepCtx(ctx, wait) {
			return
		}
	}
}

// checkBrowser tries the browser and records the result; a failure counts once it happened twice.
func (n *Node) checkBrowser(ctx context.Context, try func(context.Context) store.CheckItem, again time.Duration) bool {
	it := try(ctx)
	if !it.OK && sleepCtx(ctx, again) {
		it = try(ctx)
	}
	if ctx.Err() != nil {
		return false
	}
	n.setBrowser(it)
	return it.OK
}

// setBrowser records whether the browser works and tells the control plane at once when that changed.
func (n *Node) setBrowser(it store.CheckItem) {
	problem := ""
	if !it.OK {
		problem = firstNonEmptyStr(it.Detail, "浏览器打不开")
	}
	n.mu.Lock()
	changed := !n.browserTried || n.browserError != problem
	n.browserTried, n.browserError = true, problem
	n.mu.Unlock()
	if changed {
		n.requestReport()
	}
}

// sleepCtx waits for d; false when ctx ended first.
func sleepCtx(ctx context.Context, d time.Duration) bool {
	select {
	case <-ctx.Done():
		return false
	case <-time.After(d):
		return true
	}
}
