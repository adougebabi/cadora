package space

import (
	"context"
	"encoding/base64"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/engine"
	"cadora/internal/store"
)

func TestFeedbackImageReachesClaude(t *testing.T) {
	const original = "\x89PNG\r\n\x1a\n\x00\xff"
	n := &Node{Dir: t.TempDir(), Cfg: &Config{Server: "http://app.test"}, HTTP: &http.Client{Transport: hotfixTransport{http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/space/v1/artifacts/I-1" {
			t.Errorf("unexpected request %s", r.URL.Path)
		}
		w.Write([]byte(original))
	})}}}
	spec := store.RunSpec{Kind: "design", RunID: "R-1", Brief: "看图 {{file:feedback/I-1.png}}", Files: []store.RunFile{{ArtifactID: "I-1", Path: "feedback/I-1.png", InputImage: true}}}
	rep := newReporter(n, spec.RunID, nil)
	ctx := context.Background()
	if err := n.fetchFiles(ctx, &spec, rep); err != nil {
		t.Fatal(err)
	}
	bin := t.TempDir()
	t.Setenv("PATH", bin+":"+os.Getenv("PATH"))
	// Like Claude Code with stream-json input: it takes the first message as soon as its line arrives,
	// answers, then waits for the input to close (the space keeps it open for steering until the result).
	if err := os.WriteFile(filepath.Join(bin, "claude"), []byte(`#!/bin/sh
head -n 1 > input.json
echo '{"type":"result","subtype":"success","result":"ok"}'
cat > /dev/null
`), 0700); err != nil {
		t.Fatal(err)
	}
	work := t.TempDir()
	if _, _, err := n.runEngine(ctx, engine.Claude{}, spec, work, spec.Brief, nil, rep); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(work, "input.json"))
	if err != nil || !strings.Contains(string(data), base64.StdEncoding.EncodeToString([]byte(original))) {
		t.Fatalf("missing original in Claude input: %s %v", data, err)
	}
}
