package engine

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCustomDefCheck(t *testing.T) {
	for _, c := range []struct {
		def  CustomDef
		bin  string
		fail bool
	}{
		{CustomDef{Key: "gemini", Command: "gemini -y -p {prompt}"}, "gemini", false},
		{CustomDef{Key: "aider", Command: "OPENAI_API_BASE=x aider --yes --message-file {prompt_file}"}, "aider", false},
		{CustomDef{Key: "x", Command: `"$HOME/bin/tool" run`, Binary: "tool"}, "tool", false},
		{CustomDef{Key: "claude", Command: "claude -p {prompt}"}, "", true},
		{CustomDef{Key: "Gemini", Command: "gemini"}, "", true},
		{CustomDef{Key: "g", Command: "  "}, "", true},
		{CustomDef{Key: "g", Command: "$TOOL run"}, "", true},
	} {
		d := c.def
		err := d.Check()
		if (err != nil) != c.fail || (!c.fail && d.Binary != c.bin) {
			t.Errorf("%+v: err=%v binary=%q", c.def, err, d.Binary)
		}
	}
}

func TestCustomRun(t *testing.T) {
	work := filepath.Join(t.TempDir(), "work")
	os.Mkdir(work, 0o755)
	prompt := "fix it; don't `rm` $HOME"
	c := Custom{Def: CustomDef{Key: "t", Command: `printf '%s\n' {prompt} > a.txt; cat {prompt_file} > b.txt; cat > c.txt; echo "model {model}"`}}
	events := make(chan Event, 16)
	res, err := c.Run(context.Background(), Invocation{Dir: work, Prompt: prompt, Model: "m 1"}, events)
	if err != nil || !res.OK || res.Summary != "model 'm 1'" && res.Summary != "model m 1" {
		t.Fatalf("res=%+v err=%v", res, err)
	}
	for _, f := range []string{"a.txt", "b.txt", "c.txt"} {
		b, _ := os.ReadFile(filepath.Join(work, f))
		if strings.TrimSpace(string(b)) != prompt {
			t.Errorf("%s = %q", f, b)
		}
	}
	// The prompt file lives outside the worktree and is removed afterwards.
	left, _ := filepath.Glob(filepath.Join(filepath.Dir(work), "prompt-*"))
	if len(left) != 0 {
		t.Errorf("prompt file left behind: %v", left)
	}

	q := Custom{Def: CustomDef{Key: "q", Command: "echo 'Error: Resource exhausted (429)'; exit 1", QuotaText: "quota|resource exhausted"}}
	res, err = q.Run(context.Background(), Invocation{Dir: work}, make(chan Event, 16))
	if err != nil || !res.QuotaHit {
		t.Fatalf("quota not recognised: %+v %v", res, err)
	}
	f := Custom{Def: CustomDef{Key: "f", Command: "echo trying; echo 'boom' >&2; exit 2"}}
	res, err = f.Run(context.Background(), Invocation{Dir: work}, make(chan Event, 16))
	if err != nil || res.OK || res.QuotaHit || !strings.Contains(res.Summary, "boom") {
		t.Fatalf("failure: %+v %v", res, err)
	}
}
