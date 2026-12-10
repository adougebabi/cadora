// Command cadora runs the control plane and, later, space nodes and plugins.
package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"cadora/internal/api"
	"cadora/internal/brand"
	"cadora/internal/events"
	"cadora/internal/pm"
	"cadora/internal/provider"
	"cadora/internal/seed"
	"cadora/internal/space"
	"cadora/internal/store"
	"cadora/internal/webui"
)

// Version is set at build time with -ldflags "-X main.Version=…".
var Version = "dev"

func main() {
	if len(os.Args) < 2 {
		usage()
		os.Exit(2)
	}
	var err error
	switch os.Args[1] {
	case "server":
		err = serve(os.Args[2:])
	case "user":
		err = user(os.Args[2:])
	case "backup":
		err = backup(os.Args[2:])
	case "space":
		err = spaceCmd(os.Args[2:])
	case "project":
		err = projectCmd(os.Args[2:])
	case "version", "--version":
		fmt.Println(brand.Binary, Version)
	case "help", "-h", "--help":
		usage()
	default:
		fmt.Fprintf(os.Stderr, "%s: unknown command %q\n\n", brand.Binary, os.Args[1])
		usage()
		os.Exit(2)
	}
	if err != nil {
		fmt.Fprintf(os.Stderr, "%s: %v\n", brand.Binary, err)
		os.Exit(1)
	}
}

func usage() {
	fmt.Fprintf(os.Stderr, `%s %s — your AI project team on your own machines

Usage: %s <command> [flags]

  server        run the control plane (web app + API)
  user          set-password <name>: create a login or change its password (reads the password from stdin)
  backup        <file>: write a consistent copy of the database
  project       add <id> --repo URL [--target main] [--name NAME] | assign <project> <space>
  space         join <server-url> --invite CODE --name NAME [--slots N] [--labels a,b] | run
  version       print the version

Common flag: --data DIR (default $%sDATA or ~/%s)
`, brand.Name, Version, brand.Binary, brand.EnvPrefix, brand.DataDir)
}

func dataDir(fs *flag.FlagSet) *string {
	def := os.Getenv(brand.EnvPrefix + "DATA")
	if def == "" {
		home, _ := os.UserHomeDir()
		def = filepath.Join(home, brand.DataDir)
	}
	return fs.String("data", def, "data directory")
}

func openStore(dir string) (*store.Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	return store.Open(filepath.Join(dir, "control.db"))
}

func serve(args []string) error {
	fs := flag.NewFlagSet("server", flag.ExitOnError)
	dir := dataDir(fs)
	addr := fs.String("addr", "127.0.0.1:8740", "listen address")
	seedName := fs.String("seed", "", "load a scenario into an empty database (demo)")
	publicURL := fs.String("public-url", os.Getenv(brand.EnvPrefix+"PUBLIC_URL"), "address spaces use to reach this server (shown in join commands)")
	fs.Parse(args)

	st, err := openStore(*dir)
	if err != nil {
		return err
	}
	defer st.Close()
	st.DataDir = *dir
	if *seedName != "" {
		if *seedName != "demo" {
			return fmt.Errorf("unknown seed %q (only demo exists)", *seedName)
		}
		if empty, err := st.Empty(); err != nil {
			return err
		} else if empty {
			if err := seed.Demo(st, *dir); err != nil {
				return fmt.Errorf("load demo: %w", err)
			}
			log.Printf("loaded the demo scenario")
		}
	}
	if has, err := st.HasUsers(); err != nil {
		return err
	} else if !has {
		log.Printf("no login yet: run `%s user set-password <name> --data %s` first", brand.Binary, *dir)
	}

	hub := events.New()
	st.OnChange = hub.Publish
	prov := provider.FromEnv()
	agent := pm.New(st, prov)
	st.ExplainFailure = agent.ExplainFailure
	log.Printf("PM model: %s", prov.Name())
	srv := &api.Server{Store: st, Events: hub, DataDir: *dir, Version: Version, PublicURL: strings.TrimRight(*publicURL, "/"),
		OnUserMessage: agent.Handle, ProviderName: prov.Name()}
	ui := webui.FS()
	if ui == nil {
		log.Printf("this binary has no web app built in; serving the API only")
	}
	httpSrv := &http.Server{Addr: *addr, Handler: srv.Handler(ui), ReadHeaderTimeout: 10 * time.Second}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	// The clock tick: offline spaces, lost runs, quota resets (store.Sweep).
	go func() {
		t := time.NewTicker(15 * time.Second)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				if err := st.Sweep(); err != nil {
					log.Printf("sweep: %v", err)
				}
			}
		}
	}()
	go func() {
		<-ctx.Done()
		shut, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		httpSrv.Shutdown(shut)
	}()
	log.Printf("%s %s listening on http://%s (data: %s)", brand.Name, Version, *addr, *dir)
	if err := httpSrv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func user(args []string) error {
	if len(args) < 1 || args[0] != "set-password" {
		return fmt.Errorf("usage: %s user set-password <name> [--data DIR]  (password on stdin)", brand.Binary)
	}
	fs := flag.NewFlagSet("user", flag.ExitOnError)
	dir := dataDir(fs)
	rest := args[1:]
	// Accept flags before or after the name: Go's flag package stops at the first positional argument.
	var name string
	if len(rest) > 0 && !strings.HasPrefix(rest[0], "-") {
		name, rest = rest[0], rest[1:]
	}
	fs.Parse(rest)
	if name == "" && fs.NArg() == 1 {
		name = fs.Arg(0)
	} else if name == "" || fs.NArg() != 0 {
		return fmt.Errorf("usage: %s user set-password <name> [--data DIR]  (password on stdin)", brand.Binary)
	}
	fmt.Fprint(os.Stderr, "password (12+ characters): ")
	line, err := bufio.NewReader(os.Stdin).ReadString('\n')
	if err != nil && line == "" {
		return fmt.Errorf("read password: %w", err)
	}
	st, err := openStore(*dir)
	if err != nil {
		return err
	}
	defer st.Close()
	if err := st.SetPassword(name, strings.TrimRight(line, "\r\n")); err != nil {
		return err
	}
	fmt.Fprintf(os.Stderr, "\nlogin %s is ready\n", name)
	return nil
}

func backup(args []string) error {
	fs := flag.NewFlagSet("backup", flag.ExitOnError)
	dir := dataDir(fs)
	fs.Parse(args)
	if fs.NArg() != 1 {
		return fmt.Errorf("usage: %s backup <file> [--data DIR]", brand.Binary)
	}
	st, err := openStore(*dir)
	if err != nil {
		return err
	}
	defer st.Close()
	return st.Backup(fs.Arg(0))
}

// splitFlags lets positional arguments and flags come in any order (Go's flag package stops at the first positional).
func splitFlags(fs *flag.FlagSet, args []string) []string {
	var pos []string
	for len(args) > 0 {
		fs.Parse(args)
		args = fs.Args()
		if len(args) == 0 {
			break
		}
		pos = append(pos, args[0])
		args = args[1:]
	}
	return pos
}

func spaceCmd(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("usage: %s space join <server-url> --invite CODE --name NAME | space run", brand.Binary)
	}
	fs := flag.NewFlagSet("space", flag.ExitOnError)
	dir := dataDir(fs)
	invite := fs.String("invite", "", "one-time invite code from the Spaces page")
	host, _ := os.Hostname()
	name := fs.String("name", host, "name shown for this machine")
	slots := fs.Int("slots", 1, "how many runs at once")
	labels := fs.String("labels", "", "comma-separated labels, e.g. local-model,gpu")
	pos := splitFlags(fs, args[1:])
	switch args[0] {
	case "join":
		if len(pos) != 1 || *invite == "" {
			return fmt.Errorf("usage: %s space join <server-url> --invite CODE --name NAME [--slots N] [--labels a,b]", brand.Binary)
		}
		var ls []string
		for _, l := range strings.Split(*labels, ",") {
			if l = strings.TrimSpace(l); l != "" {
				ls = append(ls, l)
			}
		}
		cfg, err := space.Join(*dir, pos[0], *invite, *name, *slots, ls)
		if err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "joined as space %s; start it with `%s space run --data %s`\n", cfg.SpaceID, brand.Binary, *dir)
		return nil
	case "run":
		cfg, err := space.LoadConfig(*dir)
		if err != nil {
			return err
		}
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		n := &space.Node{Dir: *dir, Cfg: cfg, Version: Version}
		return n.Run(ctx)
	}
	return fmt.Errorf("unknown space command %q", args[0])
}

func projectCmd(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("usage: %s project add <id> --repo URL | project assign <project> <space>", brand.Binary)
	}
	fs := flag.NewFlagSet("project", flag.ExitOnError)
	dir := dataDir(fs)
	repo := fs.String("repo", "", "git URL the spaces clone and push to")
	target := fs.String("target", "main", "branch tasks start from and merge into")
	name := fs.String("name", "", "display name")
	pos := splitFlags(fs, args[1:])
	st, err := openStore(*dir)
	if err != nil {
		return err
	}
	defer st.Close()
	switch args[0] {
	case "add":
		if len(pos) != 1 {
			return fmt.Errorf("usage: %s project add <id> --repo URL [--target main] [--name NAME]", brand.Binary)
		}
		p, err := st.CreateProject(pos[0], *name, *repo, *target)
		if err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "project %s added (bots: PM, 开发-1 on Claude Code)\n", p.ID)
		return nil
	case "assign":
		if len(pos) != 2 {
			return fmt.Errorf("usage: %s project assign <project> <space>", brand.Binary)
		}
		return st.AssignSpace(pos[0], pos[1])
	}
	return fmt.Errorf("unknown project command %q", args[0])
}
