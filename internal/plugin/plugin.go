// Package plugin hosts out-of-process plugins (design §9.2): an executable that speaks JSON-RPC 2.0 over
// stdio with Content-Length framing (as LSP does), described by a plugin.json manifest. Built-in slot
// implementations and plugins share the same Go interfaces; this package adapts a plugin to them.
package plugin

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
)

// Protocol is the plugin protocol version this host speaks.
const Protocol = 1

// Manifest is plugin.json.
type Manifest struct {
	Name         string          `json:"name"`
	Version      string          `json:"version"`
	Slot         string          `json:"slot"` // engine (more slots later)
	Side         string          `json:"side"` // space or control
	Protocol     int             `json:"protocol"`
	Command      []string        `json:"command"` // relative to the plugin directory
	Description  string          `json:"description,omitempty"`
	Engine       *EngineInfo     `json:"engine,omitempty"`
	Permissions  Permissions     `json:"permissions"`
	ConfigSchema json.RawMessage `json:"config_schema,omitempty"`
}

type EngineInfo struct {
	Key   string `json:"key"`   // what bots refer to, e.g. "gemini"
	Label string `json:"label"` // shown to people
}

// Permissions a plugin asks for. Secrets are enforced: the plugin process only receives the environment
// variables it names here (plus PATH, HOME and locale). Network access is declared, not sandboxed.
type Permissions struct {
	Network bool     `json:"network"`
	Secrets []string `json:"secrets"`
}

var nameRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,39}$`)
var keyRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,23}$`)

// reservedKeys are built-in engine keys a plugin may not take over.
var reservedKeys = map[string]bool{"claude": true, "codex": true, "opencode": true, "script": true}

// Load reads and checks a plugin directory's manifest.
func Load(dir string) (*Manifest, error) {
	raw, err := os.ReadFile(filepath.Join(dir, "plugin.json"))
	if err != nil {
		return nil, fmt.Errorf("no plugin.json in %s", dir)
	}
	var m Manifest
	if err := json.Unmarshal(raw, &m); err != nil {
		return nil, fmt.Errorf("plugin.json: %v", err)
	}
	switch {
	case !nameRe.MatchString(m.Name):
		return nil, fmt.Errorf("plugin name %q must be 2–40 lowercase letters, digits or dashes", m.Name)
	case m.Protocol != Protocol:
		return nil, fmt.Errorf("plugin %s speaks protocol %d; this version supports %d", m.Name, m.Protocol, Protocol)
	case len(m.Command) == 0:
		return nil, fmt.Errorf("plugin %s has no command", m.Name)
	case m.Slot != "engine":
		return nil, fmt.Errorf("plugin %s: slot %q is not supported yet (engine is)", m.Name, m.Slot)
	case m.Engine == nil || !keyRe.MatchString(m.Engine.Key):
		return nil, fmt.Errorf("engine plugin %s needs engine.key (lowercase letters, digits, dashes)", m.Name)
	case reservedKeys[m.Engine.Key]:
		return nil, fmt.Errorf("engine key %q is built in", m.Engine.Key)
	}
	if m.Side == "" {
		m.Side = "space"
	}
	if m.Engine.Label == "" {
		m.Engine.Label = m.Engine.Key
	}
	for _, s := range m.Permissions.Secrets {
		if !regexp.MustCompile(`^[A-Z][A-Z0-9_]{1,63}$`).MatchString(s) {
			return nil, fmt.Errorf("secret name %q is not an environment variable name", s)
		}
	}
	return &m, nil
}

// Installed lists plugins under <dir>/plugins that load cleanly; broken ones come back as errors.
func Installed(dataDir string) ([]Installed_, []error) {
	root := filepath.Join(dataDir, "plugins")
	entries, _ := os.ReadDir(root)
	var out []Installed_
	var errs []error
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		dir := filepath.Join(root, e.Name())
		m, err := Load(dir)
		if err != nil {
			errs = append(errs, err)
			continue
		}
		out = append(out, Installed_{Dir: dir, Manifest: m})
	}
	return out, errs
}

// Installed_ is one plugin on disk.
type Installed_ struct {
	Dir      string
	Manifest *Manifest
}

// environ is the environment a plugin process gets: basics plus the secrets it declared.
func environ(perm Permissions) []string {
	keep := map[string]bool{"PATH": true, "HOME": true, "LANG": true, "LC_ALL": true, "TMPDIR": true, "USER": true}
	for _, s := range perm.Secrets {
		keep[s] = true
	}
	var env []string
	for _, kv := range os.Environ() {
		k, _, _ := strings.Cut(kv, "=")
		if keep[k] {
			env = append(env, kv)
		}
	}
	return env
}

// ---------- JSON-RPC over stdio with Content-Length framing ----------

type rpcMessage struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      *int64          `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

func (e *rpcError) Error() string { return fmt.Sprintf("plugin error %d: %s", e.Code, e.Message) }

// conn is one plugin process's message stream.
type conn struct {
	w      io.Writer
	r      *bufio.Reader
	mu     sync.Mutex
	nextID int64
}

func (c *conn) write(m rpcMessage) error {
	m.JSONRPC = "2.0"
	body, err := json.Marshal(m)
	if err != nil {
		return err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if _, err := fmt.Fprintf(c.w, "Content-Length: %d\r\n\r\n", len(body)); err != nil {
		return err
	}
	_, err = c.w.Write(body)
	return err
}

// MaxMessage caps one message from a plugin.
const MaxMessage = 8 << 20

func (c *conn) read() (*rpcMessage, error) {
	length := -1
	for {
		line, err := c.r.ReadString('\n')
		if err != nil {
			return nil, err
		}
		line = strings.TrimRight(line, "\r\n")
		if line == "" {
			break
		}
		if v, ok := strings.CutPrefix(line, "Content-Length:"); ok {
			length, err = strconv.Atoi(strings.TrimSpace(v))
			if err != nil {
				return nil, fmt.Errorf("bad Content-Length: %q", v)
			}
		}
	}
	if length < 0 || length > MaxMessage {
		return nil, errors.New("missing or too large Content-Length")
	}
	buf := make([]byte, length)
	if _, err := io.ReadFull(c.r, buf); err != nil {
		return nil, err
	}
	var m rpcMessage
	if err := json.Unmarshal(buf, &m); err != nil {
		return nil, fmt.Errorf("unreadable plugin message: %v", err)
	}
	return &m, nil
}

func (c *conn) call(method string, params any) (int64, error) {
	raw, _ := json.Marshal(params)
	c.mu.Lock()
	c.nextID++
	id := c.nextID
	c.mu.Unlock()
	return id, c.write(rpcMessage{ID: &id, Method: method, Params: raw})
}

func (c *conn) notify(method string, params any) error {
	raw, _ := json.Marshal(params)
	return c.write(rpcMessage{Method: method, Params: raw})
}
