package space

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"cadora/internal/brand"
)

//go:embed domaudit.cjs
var domAuditScript []byte

//go:embed auditpages.cjs
var auditPagesScript []byte

// pageAudit is the DOM check of one page at one width (Audit nil: the page could not be checked).
type pageAudit struct {
	Name   string                       `json:"name"`
	URL    string                       `json:"url,omitempty"`
	Width  int                          `json:"width"`
	Parts  map[string]string            `json:"parts,omitempty"` // site audit: part name → CSS selector
	Audit  *domAudit                    `json:"audit"`
	Styles map[string]map[string]string `json:"styles,omitempty"` // site audit: part name → computed style (nil: not found)
}

// auditPages runs the DOM check (domaudit.cjs) on pages with the verifier's Playwright. It needs the
// Playwright package itself, which npx provides; with a custom Playwright command (CADORA_PLAYWRIGHT) it
// is skipped. Errors only mean the pages were not checked: callers go on without it.
func (n *Node) auditPages(ctx context.Context, envVars []string, pages []pageAudit) ([]pageAudit, error) {
	if len(pages) == 0 || os.Getenv(envPlaywrightKey()) != "" {
		return nil, nil
	}
	dir, err := os.MkdirTemp(filepath.Join(n.Dir, "space"), "domaudit-")
	if err != nil {
		return nil, err
	}
	defer os.RemoveAll(dir)
	in, _ := json.Marshal(pages)
	files := map[string][]byte{"domaudit.cjs": domAuditScript, "auditpages.cjs": auditPagesScript, "pages.json": in,
		"run.sh": []byte(fmt.Sprintf("#!/bin/sh\nPW=$(dirname \"$(readlink -f \"$(command -v playwright)\")\")\nexec node %q \"$PW\" %q %q\n",
			filepath.Join(dir, "auditpages.cjs"), filepath.Join(dir, "pages.json"), filepath.Join(dir, "out.json")))}
	for name, data := range files {
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o600); err != nil {
			return nil, err
		}
	}
	pw := playwright()
	args := append(append([]string{}, pw[1:]...), "-c", "sh "+filepath.Join(dir, "run.sh"))
	for i, a := range args {
		if strings.HasPrefix(a, "playwright@") {
			args[i] = "-p" // npx -y -p playwright@x -c '…': the package's bin on PATH for the command
			args = append(args[:i+1], append([]string{a}, args[i+1:]...)...)
			break
		}
	}
	out, err := runInEnv(ctx, dir, 5*time.Minute, envVars, pw[0], args...)
	if err != nil {
		return nil, fmt.Errorf("DOM 检查没有跑成：%s", lastLine(out))
	}
	raw, err := os.ReadFile(filepath.Join(dir, "out.json"))
	if err != nil {
		return nil, err
	}
	var res []pageAudit
	return res, json.Unmarshal(raw, &res)
}

// domFindings lists the problems the DOM checks found, by page and width.
func domFindings(audits []pageAudit) []string {
	var out []string
	for _, a := range audits {
		if a.Audit == nil {
			continue
		}
		var found []string
		if len(a.Audit.Nested) > 0 {
			found = append(found, "双滚动条（"+strings.Join(a.Audit.Nested, "；")+"）")
		}
		if a.Audit.OverflowX > domOverflowSlack {
			found = append(found, fmt.Sprintf("页面横向溢出 %dpx", a.Audit.OverflowX))
		}
		if len(found) > 0 {
			out = append(out, fmt.Sprintf("%s %dpx %s", a.Name, a.Width, strings.Join(found, "、")))
		}
	}
	return out
}

func envPlaywrightKey() string { return brand.EnvPrefix + "PLAYWRIGHT" }

// runInEnv runs a command in dir with env (nil: this process's) and returns its combined output.
func runInEnv(ctx context.Context, dir string, timeout time.Duration, env []string, name string, args ...string) (string, error) {
	cctx, cancel := context.WithTimeout(ctx, timeout)
	defer cancel()
	cmd := exec.CommandContext(cctx, name, args...)
	cmd.Dir = dir
	cmd.Env = env
	cmd.WaitDelay = 2 * time.Second
	out, err := cmd.CombinedOutput()
	return string(out), err
}
