package main

import (
	"flag"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"cadora/internal/brand"
	"cadora/internal/knowledge"
)

// serviceCmd registers the control plane or a space as a background service that starts at boot:
// a systemd unit on Linux (user unit, or system unit when run as root), a launchd agent on macOS.
func serviceCmd(args []string) error {
	usage := fmt.Errorf("usage: %s service install server [--addr A] [--public-url U] | install space | uninstall server|space [--print]", brand.Binary)
	if len(args) < 2 || (args[0] != "install" && args[0] != "uninstall") || (args[1] != "server" && args[1] != "space") {
		return usage
	}
	action, role := args[0], args[1]
	fset := flag.NewFlagSet("service", flag.ExitOnError)
	dir := dataDir(fset)
	addr := fset.String("addr", ":8740", "listen address (server); 127.0.0.1:8740 keeps it to this machine")
	publicURL := fset.String("public-url", os.Getenv(brand.EnvPrefix+"PUBLIC_URL"), "address spaces use to reach the server")
	printOnly := fset.Bool("print", false, "only print the service file and the commands")
	splitFlags(fset, args[2:])

	bin, err := os.Executable()
	if err != nil {
		return err
	}
	bin, _ = filepath.EvalSymlinks(bin)
	data, _ := filepath.Abs(*dir)
	name := brand.Binary + "-" + role
	cmdline := []string{bin}
	if role == "server" {
		cmdline = append(cmdline, "server", "--data", data, "--addr", *addr)
		if *publicURL != "" {
			cmdline = append(cmdline, "--public-url", *publicURL)
		}
	} else {
		cmdline = append(cmdline, "space", "run", "--data", data)
	}
	// Engines (claude, codex, gh, git, node) are found through PATH: keep the one this shell has.
	path := os.Getenv("PATH")
	logFile := filepath.Join(data, role+".log")

	var file, content string
	var steps [][]string
	switch runtime.GOOS {
	case "darwin":
		home, _ := os.UserHomeDir()
		label := "com." + brand.Binary + "." + role
		file = filepath.Join(home, "Library", "LaunchAgents", label+".plist")
		content = launchdPlist(label, cmdline, path, logFile)
		uid := fmt.Sprint(os.Getuid())
		if action == "install" {
			steps = [][]string{{"launchctl", "bootout", "gui/" + uid, file}, {"launchctl", "bootstrap", "gui/" + uid, file}}
		} else {
			steps = [][]string{{"launchctl", "bootout", "gui/" + uid, file}}
		}
	case "linux":
		user := os.Getuid() != 0
		target := "multi-user.target"
		ctl := []string{"systemctl"}
		file = filepath.Join("/etc/systemd/system", name+".service")
		if user {
			home, _ := os.UserHomeDir()
			file = filepath.Join(home, ".config", "systemd", "user", name+".service")
			target = "default.target"
			ctl = append(ctl, "--user")
		}
		content = systemdUnit(role, cmdline, path, data, target)
		if action == "install" {
			steps = [][]string{append(append([]string{}, ctl...), "daemon-reload"), append(append([]string{}, ctl...), "enable", "--now", name)}
			if user {
				// Without lingering, user services stop when the last SSH session ends.
				steps = append(steps, []string{"loginctl", "enable-linger", os.Getenv("USER")})
			}
		} else {
			steps = [][]string{append(append([]string{}, ctl...), "disable", "--now", name)}
		}
	default:
		return fmt.Errorf("services are supported on Linux (systemd) and macOS (launchd); run `%s` by hand on %s", strings.Join(cmdline, " "), runtime.GOOS)
	}

	if *printOnly {
		if action == "install" {
			fmt.Printf("# %s\n%s\n", file, content)
		}
		for _, s := range steps {
			fmt.Println(strings.Join(s, " "))
		}
		return nil
	}
	if action == "install" {
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "wrote %s\n", file)
	}
	for i, s := range steps {
		out, err := exec.Command(s[0], s[1:]...).CombinedOutput()
		// launchctl bootout fails when the agent was not loaded yet: that is fine.
		if err != nil && !(runtime.GOOS == "darwin" && i == 0 && action == "install") {
			fmt.Fprintf(os.Stderr, "%s: %v %s\n", strings.Join(s, " "), err, strings.TrimSpace(string(out)))
		}
	}
	if action == "uninstall" {
		os.Remove(file)
		fmt.Fprintf(os.Stderr, "%s removed\n", name)
		return nil
	}
	fmt.Fprintf(os.Stderr, "%s is installed and starts at boot; log: ", name)
	if runtime.GOOS == "darwin" {
		fmt.Fprintln(os.Stderr, logFile)
	} else if os.Getuid() != 0 {
		fmt.Fprintf(os.Stderr, "journalctl --user -u %s -f\n", name)
	} else {
		fmt.Fprintf(os.Stderr, "journalctl -u %s -f\n", name)
	}
	return nil
}

func systemdUnit(role string, cmdline []string, path, data, target string) string {
	desc := map[string]string{"server": brand.Name + " control plane", "space": brand.Name + " space"}[role]
	return fmt.Sprintf(`[Unit]
Description=%s
After=network-online.target
Wants=network-online.target

[Service]
ExecStart=%s
Environment=PATH=%s
# Extra settings (CADORA_PUBLIC_URL and the like) go here, one KEY=value per line:
EnvironmentFile=-%s
Restart=on-failure
RestartSec=5

[Install]
WantedBy=%s
`, desc, systemdQuote(cmdline), path, filepath.Join(data, "env"), target)
}

func systemdQuote(args []string) string {
	out := make([]string, len(args))
	for i, a := range args {
		if strings.ContainsAny(a, " \"'\\") {
			a = `"` + strings.ReplaceAll(strings.ReplaceAll(a, `\`, `\\`), `"`, `\"`) + `"`
		}
		out[i] = a
	}
	return strings.Join(out, " ")
}

func launchdPlist(label string, cmdline []string, path, logFile string) string {
	esc := func(s string) string {
		return strings.NewReplacer("&", "&amp;", "<", "&lt;", ">", "&gt;").Replace(s)
	}
	var args strings.Builder
	for _, a := range cmdline {
		fmt.Fprintf(&args, "\t\t<string>%s</string>\n", esc(a))
	}
	return fmt.Sprintf(`<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>Label</key>
	<string>%s</string>
	<key>ProgramArguments</key>
	<array>
%s	</array>
	<key>EnvironmentVariables</key>
	<dict>
		<key>PATH</key>
		<string>%s</string>
	</dict>
	<key>RunAtLoad</key>
	<true/>
	<key>KeepAlive</key>
	<dict>
		<key>SuccessfulExit</key>
		<false/>
	</dict>
	<key>StandardOutPath</key>
	<string>%s</string>
	<key>StandardErrorPath</key>
	<string>%s</string>
</dict>
</plist>
`, esc(label), args.String(), esc(path), esc(logFile), esc(logFile))
}

// knowledgeCmd: `knowledge import-ael <checkout>` copies an AEL project's knowledge (.ael/direction.md,
// specs/, decisions/) into .cadora/ of the same working copy. It changes files only; commit them yourself.
func knowledgeCmd(args []string) error {
	if len(args) != 2 || args[0] != "import-ael" {
		return fmt.Errorf("usage: %s knowledge import-ael <repository checkout>", brand.Binary)
	}
	root := args[1]
	src := filepath.Join(root, ".ael")
	if _, err := os.Stat(src); err != nil {
		return fmt.Errorf("no .ael directory in %s", root)
	}
	n := 0
	err := filepath.WalkDir(src, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		rel, _ := filepath.Rel(src, p)
		rel = filepath.ToSlash(rel)
		dst := knowledge.Dir + "/" + rel
		if !knowledge.IsKnowledgePath(dst) {
			return nil // project.json, tokens and the like stay behind
		}
		raw, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		if _, err := knowledge.Parse(dst, raw); err != nil {
			fmt.Fprintf(os.Stderr, "skipped %s: %v\n", rel, err)
			return nil
		}
		full := filepath.Join(root, filepath.FromSlash(dst))
		if _, err := os.Stat(full); err == nil {
			fmt.Fprintf(os.Stderr, "kept existing %s\n", dst)
			return nil
		}
		if err := os.MkdirAll(filepath.Dir(full), 0o755); err != nil {
			return err
		}
		n++
		return os.WriteFile(full, raw, 0o644)
	})
	if err != nil {
		return err
	}
	fmt.Fprintf(os.Stderr, "copied %d knowledge file(s) into %s/%s; review and commit them (the .ael files are untouched)\n", n, root, knowledge.Dir)
	return nil
}
