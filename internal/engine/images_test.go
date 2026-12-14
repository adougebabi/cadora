package engine

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestFeedbackImageContent(t *testing.T) {
	inv := Invocation{Prompt: "调整间距"}
	if content, err := inv.userContent(true); err != nil || content != inv.Prompt {
		t.Fatalf("text-only: %v %v", content, err)
	}
	path := filepath.Join(t.TempDir(), "original.png")
	raw := []byte("\x89PNG\r\n\x1a\n\x00\xff")
	if err := os.WriteFile(path, raw, 0600); err != nil {
		t.Fatal(err)
	}
	inv.Images = []string{path}
	for _, anthropic := range []bool{true, false} {
		content, err := inv.userContent(anthropic)
		if err != nil {
			t.Fatal(err)
		}
		b, err := json.Marshal(content)
		if err != nil || !strings.Contains(string(b), base64.StdEncoding.EncodeToString(raw)) || !strings.Contains(string(b), "image/png") {
			t.Fatalf("missing original: %s %v", b, err)
		}
	}
	for flag, args := range map[string][]string{"--image": (Codex{}).Args(inv), "--file": (OpenCode{}).Args(inv)} {
		i := slices.Index(args, flag)
		if i < 0 || i+1 >= len(args) || args[i+1] != path {
			t.Errorf("missing %s: %v", flag, args)
		}
	}
}

func TestScriptFeedbackImages(t *testing.T) {
	path := filepath.Join(t.TempDir(), "original.png")
	if err := os.WriteFile(path, []byte("original"), 0600); err != nil {
		t.Fatal(err)
	}
	inv := Invocation{Images: []string{path}, Prompt: "brief", Command: `test "$TASK_IMAGE_COUNT" = 1 && test "$(cat <&3)" = original && test "$(cat)" = brief`}
	if res, err := (Script{}).Run(context.Background(), inv, make(chan Event, 4)); err != nil || !res.OK {
		t.Fatalf("%+v %v", res, err)
	}
}
