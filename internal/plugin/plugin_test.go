package plugin

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"cadora/internal/engine"
)

// BuildExample builds examples/plugins/engine-shout into dir and returns the plugin directory (tests).
func BuildExample(t testing.TB, dir string) string {
	t.Helper()
	src, _ := filepath.Abs(filepath.Join(repoRoot(), "examples", "plugins", "engine-shout"))
	dst := filepath.Join(dir, "engine-shout")
	os.MkdirAll(dst, 0o755)
	raw, _ := os.ReadFile(filepath.Join(src, "plugin.json"))
	os.WriteFile(filepath.Join(dst, "plugin.json"), raw, 0o644)
	cmd := exec.Command(filepath.Join(runtime.GOROOT(), "bin", "go"), "build", "-o", filepath.Join(dst, "engine-shout"), ".")
	cmd.Dir = src
	cmd.Env = append(os.Environ(), "GOTOOLCHAIN=local")
	if out, err := cmd.CombinedOutput(); err != nil {
		t.Fatalf("build example plugin: %v %s", err, out)
	}
	return dst
}

func repoRoot() string {
	_, file, _, _ := runtime.Caller(0)
	return filepath.Join(filepath.Dir(file), "..", "..")
}

func TestExampleEnginePlugin(t *testing.T) {
	dir := BuildExample(t, t.TempDir())
	m, err := Load(dir)
	if err != nil {
		t.Fatal(err)
	}
	e := &Engine{Dir: dir, Manifest: m}
	if !e.Available() {
		t.Fatal("example plugin should be available")
	}
	t.Setenv("SHOUT_TOKEN", "s3cret")
	t.Setenv("NOT_DECLARED", "leak")
	work := t.TempDir()
	ch := make(chan engine.Event, 10)
	res, err := e.Run(context.Background(), engine.Invocation{Dir: work, Prompt: "# 任务 T-1：hello world\n..."}, ch)
	close(ch)
	if err != nil || !res.OK || res.Usage.CostUSD != 0.01 {
		t.Fatalf("run: %v %+v", err, res)
	}
	body, _ := os.ReadFile(filepath.Join(work, "SHOUT.md"))
	if !strings.Contains(string(body), "HELLO WORLD") || !strings.Contains(string(body), "secret visible: yes") || !strings.Contains(string(body), "other env visible: false") {
		t.Fatalf("SHOUT.md = %s", body)
	}
	var kinds []string
	for ev := range ch {
		kinds = append(kinds, ev.Kind)
	}
	if strings.Join(kinds, ",") != "activity,log" {
		t.Fatalf("events = %v", kinds)
	}
}

func TestManifestChecks(t *testing.T) {
	cases := map[string]string{
		"protocol": `{"name":"x-y","slot":"engine","protocol":2,"command":["./x"],"engine":{"key":"xy"}}`,
		"reserved": `{"name":"x-y","slot":"engine","protocol":1,"command":["./x"],"engine":{"key":"claude"}}`,
		"slot":     `{"name":"x-y","slot":"channel","protocol":1,"command":["./x"],"engine":{"key":"xy"}}`,
		"secret":   `{"name":"x-y","slot":"engine","protocol":1,"command":["./x"],"engine":{"key":"xy"},"permissions":{"secrets":["bad name"]}}`,
	}
	for name, raw := range cases {
		dir := t.TempDir()
		os.WriteFile(filepath.Join(dir, "plugin.json"), []byte(raw), 0o644)
		if _, err := Load(dir); err == nil {
			t.Errorf("%s: manifest should be refused", name)
		}
	}
}
