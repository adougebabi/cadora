package space

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/model"
)

// cadora: T-910 C2
func TestT910FailedCheckIncludesCurrentAPIProcessLog(t *testing.T) {
	logPath := filepath.Join(t.TempDir(), "api.log")
	want := "space test-space reported invalid capabilities: malformed feature list; treating it as outdated"
	if err := os.WriteFile(logPath, []byte("GET /healthz 200\n"+want+"\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	e := &verifyEnv{work: t.TempDir(), extraEnv: []string{"CADORA_API_LOG=" + logPath}}
	rep := newReporter(nil, "T-910", nil)
	got := e.checkOnce(context.Background(), model.Check{ID: "capability-report", Run: "exit 1"}, rep)
	if got.Status != "fail" || !strings.Contains(got.Summary, want) || !strings.Contains(got.Output, want) {
		t.Fatalf("failed check did not include the API process log record: status=%q summary=%q output=%q", got.Status, got.Summary, got.Output)
	}
	if strings.Contains(got.Output, "GET /healthz") {
		t.Fatalf("unrelated API log line was included: %q", got.Output)
	}
}
