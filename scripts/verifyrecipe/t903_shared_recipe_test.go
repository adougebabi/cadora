package verifyrecipe

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
	"time"

	"gopkg.in/yaml.v3"
)

// cadora: T-903 C3
func TestSharedAPIRecipe(t *testing.T) {
	root := filepath.Join("..", "..")
	raw, err := os.ReadFile(filepath.Join(root, ".cadora", "recipes", "verify.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if regexp.MustCompile(`T-[0-9]{2,}`).Match(raw) {
		t.Error("shared recipe contains a task-specific reference")
	}
	var recipe struct {
		Services []struct {
			Name       string
			Start      string
			Log        string
			CaptureLog bool `yaml:"capture_log"`
		}
	}
	if err := yaml.Unmarshal(raw, &recipe); err != nil {
		t.Fatal(err)
	}
	for _, service := range recipe.Services {
		if service.Name != "api" {
			continue
		}
		if !service.CaptureLog || !strings.Contains(service.Log, "{{port:api}}") {
			t.Error("API must capture evidence and isolate live logs by service port")
		}
		if regexp.MustCompile(`(?i)\b(?:CADORA_)?TASK_(?:ID|TYPE|KIND|FEATURE)\b`).MatchString(service.Start) {
			t.Error("API startup depends on task identity or type")
		}
		checkAPIBuild(t, root, service.Start)
		return
	}
	t.Fatal("shared recipe has no API service")
}

// Exercise the recipe's actual Go build and environment defaults without
// rebuilding the web app or starting another long-lived server.
func checkAPIBuild(t *testing.T, root, start string) {
	t.Helper()
	var build, policy string
	for _, line := range strings.Split(start, "\n") {
		line = strings.TrimSpace(line)
		if strings.Contains(line, "go build ") {
			build = line
		}
		if strings.HasPrefix(line, "export CADORA_SPACE_AUTO_UPDATE=") {
			policy = line
		}
	}
	if build == "" || policy == "" {
		t.Fatal("missing API build or update policy")
	}
	ctx, cancel := context.WithTimeout(t.Context(), 150*time.Second)
	defer cancel()
	// The recipe uses an executable GOTMPDIR on spaces where /tmp is noexec.
	dir, err := os.MkdirTemp(os.Getenv("GOTMPDIR"), "verify-api-")
	if err != nil {
		t.Fatal(err)
	}
	defer os.RemoveAll(dir)
	t.Setenv("D", dir)
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "off")
	script := strings.Join([]string{"set -e", build, policy, `"$D/cadora" version`, `echo "$CADORA_SPACE_AUTO_UPDATE"`}, "\n")
	for _, tc := range []struct{ version, policy, want string }{
		{"", "", "cadora v0.0.2\non"},
		{"v2.3.4", "off", "cadora v2.3.4\noff"},
	} {
		t.Setenv("CADORA_VERIFY_SERVER_VERSION", tc.version)
		t.Setenv("CADORA_VERIFY_SPACE_AUTO_UPDATE", tc.policy)
		cmd := exec.CommandContext(ctx, "sh", "-c", script)
		cmd.Dir = root
		var stderr strings.Builder
		cmd.Stderr = &stderr
		out, err := cmd.Output()
		if err != nil {
			t.Fatalf("API build: %v: %s", err, stderr.String())
		}
		if got := strings.TrimSpace(string(out)); got != tc.want {
			t.Errorf("API version and update policy = %q, want %q", got, tc.want)
		}
	}
}
