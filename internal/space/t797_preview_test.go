package space

import (
	"context"
	"errors"
	"net"
	"os/exec"
	"strings"
	"syscall"
	"testing"

	"cadora/internal/flow"
)

// cadora: T-797 C1
func TestT797TargetPreviewHealth(t *testing.T) {
	if _, err := exec.LookPath("python3"); err != nil {
		t.Skip("python3 is needed for the temporary HTTP fixture")
	}
	f := newPrepareFixture(t)
	ctx := context.Background()
	f.sh(f.origin, "git checkout -qb cadora/T-797")
	f.commit(map[string]string{
		flow.RecipePath: "services:\n  - name: preview\n    start: exec python3 -m http.server {{port}} --bind 127.0.0.1\n    health: /health.txt\n    timeout: 5\n",
		"health.txt":    "ok\n",
	})
	if _, err := CheckTargetPreview(ctx, f.origin, "main"); err == nil || !strings.Contains(err.Error(), "缺少验收配方") {
		t.Fatalf("task branch's recipe must not be used before it lands: %v", err)
	}
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if errors.Is(err, syscall.EPERM) {
		t.Skip("this environment disallows the loopback socket needed by the preview service")
	}
	if err != nil {
		t.Fatal(err)
	}
	listener.Close()
	f.sh(f.origin, "git checkout -q main && git merge --ff-only -q cadora/T-797")
	got, err := CheckTargetPreview(ctx, f.origin, "main")
	if err != nil || !strings.Contains(got, "main ") || !strings.Contains(got, "/health.txt") {
		t.Fatalf("expected the target preview health to pass, got %q: %v", got, err)
	}
	f.sh(f.origin, "git rm -q health.txt && git commit -qm 'remove the health endpoint'")
	if _, err := CheckTargetPreview(ctx, f.origin, "main"); err == nil || !strings.Contains(err.Error(), "404") {
		t.Fatalf("an answering service with a missing health endpoint must fail: %v", err)
	}
}
