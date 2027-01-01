package space

import (
	"context"
	"testing"
	"time"

	"cadora/internal/store"
)

func TestCheckBrowser(t *testing.T) {
	n := &Node{reportReady: make(chan struct{}, 1)}
	results := []bool{false, true, false, false, true}
	try := func(context.Context) store.CheckItem {
		ok := results[0]
		results = results[1:]
		return store.CheckItem{Key: "browser", OK: ok, Detail: "libnss3 missing"}
	}
	// One failure on a busy machine is not believed.
	if !n.checkBrowser(t.Context(), try, time.Millisecond) || !n.browserTried || n.browserError != "" {
		t.Fatalf("single failure: %v %q", n.browserTried, n.browserError)
	}
	<-n.reportReady
	if n.checkBrowser(t.Context(), try, time.Millisecond) || n.browserError != "libnss3 missing" {
		t.Fatalf("failed twice: %q", n.browserError)
	}
	<-n.reportReady // the control plane hears at once, so nothing more is dispatched
	if !n.checkBrowser(t.Context(), try, time.Millisecond) || n.browserError != "" {
		t.Fatalf("recovered: %q", n.browserError)
	}
}
