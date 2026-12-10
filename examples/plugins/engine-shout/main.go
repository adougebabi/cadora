// engine-shout is an example engine plugin. A real plugin would drive an agent CLI or API here; this one
// writes SHOUT.md so the whole path (install, handshake, events, result, commit) can be tried and tested.
//
// Build: go build -o engine-shout .   Install: cadora plugin add ./examples/plugins/engine-shout
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"
)

type msg struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      *int64          `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  any             `json:"result,omitempty"`
}

var in = bufio.NewReader(os.Stdin)

func read() (*msg, error) {
	n := -1
	for {
		line, err := in.ReadString('\n')
		if err != nil {
			return nil, err
		}
		line = strings.TrimSpace(line)
		if line == "" {
			break
		}
		if v, ok := strings.CutPrefix(line, "Content-Length:"); ok {
			n, _ = strconv.Atoi(strings.TrimSpace(v))
		}
	}
	buf := make([]byte, n)
	if _, err := io.ReadFull(in, buf); err != nil {
		return nil, err
	}
	var m msg
	return &m, json.Unmarshal(buf, &m)
}

func send(m msg) {
	m.JSONRPC = "2.0"
	b, _ := json.Marshal(m)
	fmt.Printf("Content-Length: %d\r\n\r\n%s", len(b), b)
}

func event(kind, text string) {
	p, _ := json.Marshal(map[string]any{"kind": kind, "text": text})
	send(msg{Method: "engine.event", Params: p})
}

func main() {
	for {
		m, err := read()
		if err != nil {
			return
		}
		switch m.Method {
		case "initialize":
			send(msg{ID: m.ID, Result: map[string]any{"protocol": 1, "name": "engine-shout"}})
		case "engine.detect":
			send(msg{ID: m.ID, Result: map[string]any{"available": true}})
		case "engine.start":
			var p struct {
				Dir    string `json:"dir"`
				Prompt string `json:"prompt"`
			}
			json.Unmarshal(m.Params, &p)
			title := strings.TrimSpace(strings.TrimPrefix(strings.SplitN(p.Prompt, "\n", 2)[0], "#"))
			event("activity", "改 SHOUT.md")
			// Only declared secrets reach the plugin: SHOUT_TOKEN is visible, anything else is not.
			secret := "no"
			if os.Getenv("SHOUT_TOKEN") != "" {
				secret = "yes"
			}
			body := fmt.Sprintf("# %s\n\nsecret visible: %s\nother env visible: %v\n", strings.ToUpper(title), secret, os.Getenv("NOT_DECLARED") != "")
			if err := os.WriteFile(filepath.Join(p.Dir, "SHOUT.md"), []byte(body), 0o644); err != nil {
				send(msg{ID: m.ID, Result: map[string]any{"ok": false, "summary": err.Error()}})
				continue
			}
			event("log", "wrote SHOUT.md")
			send(msg{ID: m.ID, Result: map[string]any{"ok": true, "summary": "写好了 SHOUT.md", "usage": map[string]any{"costUSD": 0.01}}})
		case "shutdown":
			return
		}
	}
}
