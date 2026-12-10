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
	"cadora/internal/seed"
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
	fs.Parse(args)

	st, err := openStore(*dir)
	if err != nil {
		return err
	}
	defer st.Close()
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
	srv := &api.Server{Store: st, Events: hub, DataDir: *dir, Version: Version}
	ui := webui.FS()
	if ui == nil {
		log.Printf("this binary has no web app built in; serving the API only")
	}
	httpSrv := &http.Server{Addr: *addr, Handler: srv.Handler(ui), ReadHeaderTimeout: 10 * time.Second}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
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
