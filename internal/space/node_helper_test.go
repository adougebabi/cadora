package space_test

import (
	"context"
	"testing"

	"cadora/internal/space"
)

// startNode runs the node until the test ends and waits for it to stop before the test's temporary
// directories are removed: a node still writing under its directory would make that cleanup fail.
func startNode(t *testing.T, ctx context.Context, n *space.Node) {
	t.Helper()
	ctx, cancel := context.WithCancel(ctx)
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		n.Run(ctx)
	}()
	t.Cleanup(func() {
		cancel()
		<-stopped
	})
}
