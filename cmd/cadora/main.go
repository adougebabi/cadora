// Command cadora runs the control plane and, later, space nodes and plugins.
package main

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"cadora/internal/api"
	"cadora/internal/brand"
	"cadora/internal/cadoraissue"
	"cadora/internal/chatmodel"
	"cadora/internal/events"
	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/plugin"
	"cadora/internal/pm"
	"cadora/internal/seed"
	"cadora/internal/space"
	"cadora/internal/spacebuild"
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
	case "usage":
		err = usageCmd(os.Args[2:], os.Stdout)
	case "retro":
		err = retroCmd(os.Args[2:], os.Stdout)
	case "backup":
		err = backup(os.Args[2:])
	case "space":
		err = spaceCmd(os.Args[2:])
	case "project":
		err = projectCmd(os.Args[2:])
	case "plugin":
		err = pluginCmd(os.Args[2:])
	case "bot":
		err = botCmd(os.Args[2:])
	case "service":
		err = serviceCmd(os.Args[2:])
	case "recipe":
		err = recipeCmd(os.Args[2:])
	case "healthcheck":
		err = healthcheck(os.Args[2:])
	case "knowledge":
		err = knowledgeCmd(os.Args[2:])
	case "version", "--version":
		var version string
		version, err = executableVersion()
		if err == nil {
			fmt.Println(brand.Binary, version)
		}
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

// A source build can serve as a demo release. Identify the actual executable so
// the version advertised by the server also passes the space's download check.
func executableVersion() (string, error) {
	if Version != "dev" {
		return Version, nil
	}
	path, err := os.Executable()
	if err != nil {
		return "", err
	}
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", err
	}
	return fmt.Sprintf("v0.0.2-dev+%x", h.Sum(nil)[:8]), nil
}

func usage() {
	fmt.Fprintf(os.Stderr, `%s %s — your AI project team on your own machines

Usage: %s <command> [flags]

  server        run the control plane (web app + API)
  user          set-password <name>: create a login or change its password (reads the password from stdin)
  backup        <file>: write a consistent copy of the database
  usage         --project <id> [--days N]  show usage per completed task
  retro         --project <id> [--days N]  list the period's recurring problems (what PM's retrospective is built from)
  project       add <id> --repo URL [--target main] [--name NAME] | assign <project> <space> | backfill-t97 <project>
  space         join <server-url> --invite CODE --name NAME [--slots N] [--labels a,b] | run
  plugin        add <dir|git-url> [--yes] | list | remove <name>   (on the machine that runs it)
  bot           add <project> --role dev|design|verify --engine KEY --name NAME
  service       install server [--addr A] [--public-url U] | install space | uninstall server|space [--print]
  knowledge     import-ael <checkout>: copy an AEL project's .ael/ knowledge into .cadora/
  recipe        validate [file] | preview-check --repo URL --target BRANCH
  healthcheck   [url]: exit 0 when the server answers /healthz (default http://127.0.0.1:8740), for containers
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
	addr := fs.String("addr", envOr(brand.EnvPrefix+"ADDR", ":8740"), "listen address, e.g. 127.0.0.1:8740 to keep it to this machine (default $"+brand.EnvPrefix+"ADDR or :8740, every interface)")
	seedName := fs.String("seed", "", "load a scenario into an empty database (demo)")
	publicURL := fs.String("public-url", os.Getenv(brand.EnvPrefix+"PUBLIC_URL"), "address spaces use to reach this server (shown in join commands)")
	fs.Parse(args)
	ensureDataTempDir(*dir)

	version := Version
	if *seedName == "demo" {
		var err error
		version, err = executableVersion()
		if err != nil {
			return fmt.Errorf("identify demo release: %w", err)
		}
	}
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
	if err := importProviderEnv(st); err != nil {
		return err
	}
	// PM's model is an API engine instance on its bot card; the old「设置 → 模型」becomes one (once).
	if err := st.MigrateChatModels(); err != nil {
		return fmt.Errorf("move the model settings into API engines: %w", err)
	}
	if _, err := st.DropLegacyCadoraIssueToken(); err != nil {
		return fmt.Errorf("remove retired feedback credential: %w", err)
	}
	models := &chatmodel.Resolver{Store: st}
	agent := pm.New(st, nil)
	agent.Models = models.PM
	agent.AutomationModel = models.PMForAutomation
	agent.AssistModel = models.Assist
	st.ExplainFailure = agent.ExplainFailure
	if _, name := models.AssistName(); name != "" {
		log.Printf("helper model (summaries, failure explanations): %s", name)
	}
	issueAuth := cadoraissue.NewGitHubAuth(st)
	ci := &cadoraissue.Service{Store: st, Version: Version, BaseURL: issueAuth.APIBaseURL, Auth: issueAuth}
	agent.Issues = ci
	ci.Review = agent.Review
	srv := &api.Server{Store: st, CadoraIssues: ci, Events: hub, DataDir: *dir, Version: version, SpaceBuild: spacebuild.ID(), PublicURL: strings.TrimRight(*publicURL, "/"),
		OnUserMessage: agent.Handle, Models: models, DraftDoc: agent.DraftDoc}
	// Read cache lifetime and request timing thresholds (T-92), e.g. CADORA_READ_CACHE_TTL=30s (0 turns
	// the cache off), CADORA_SLOW_REQUEST=3s, CADORA_STALL_REQUEST=15s.
	if srv.CacheTTL, err = envDuration(brand.EnvPrefix + "READ_CACHE_TTL"); err != nil {
		return err
	}
	if srv.CacheTTL == 0 && os.Getenv(brand.EnvPrefix+"READ_CACHE_TTL") != "" {
		srv.CacheTTL = -1
	}
	if srv.SlowRequest, err = envDuration(brand.EnvPrefix + "SLOW_REQUEST"); err != nil {
		return err
	}
	if srv.StallRequest, err = envDuration(brand.EnvPrefix + "STALL_REQUEST"); err != nil {
		return err
	}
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
			case <-st.QueueChanged():
			}
			if err := st.Sweep(); err != nil {
				log.Printf("sweep: %v", err)
			}
		}
	}()
	// PM reports back when a task it created from the person's message ends (design §7.6).
	// PM reviews new prototypes before they reach the person (store/prototype_gate.go).
	st.PMGatesPrototypes = true
	st.PMTriagesStops = true
	go agent.Watch(ctx, 20*time.Second)
	go func() {
		<-ctx.Done()
		shut, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		httpSrv.Shutdown(shut)
	}()
	log.Printf("%s %s listening on http://%s (data: %s)", brand.Name, version, *addr, *dir)
	if err := httpSrv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

// loadProvider builds PM's model from the settings saved in the app. Settings from the old
// <PREFIX>PROVIDER_URL/_KEY/_MODEL/_PRICE variables are copied in once, when the app has none yet.
// importProviderEnv copies PROVIDER_* from the environment into the old model settings on a first start, so
// MigrateChatModels turns them into an API engine instance like settings saved in the app.
func importProviderEnv(st *store.Store) error {
	_, saved, err := st.ProviderConfig()
	if err != nil {
		return err
	}
	if !saved {
		env := store.ProviderConfig{
			URL:   os.Getenv(brand.EnvPrefix + "PROVIDER_URL"),
			Key:   os.Getenv(brand.EnvPrefix + "PROVIDER_KEY"),
			Model: os.Getenv(brand.EnvPrefix + "PROVIDER_MODEL"),
		}
		if in, out, ok := strings.Cut(os.Getenv(brand.EnvPrefix+"PROVIDER_PRICE"), ","); ok {
			fmt.Sscan(strings.TrimSpace(in), &env.PriceIn)
			fmt.Sscan(strings.TrimSpace(out), &env.PriceOut)
		}
		if env.Complete() {
			if _, err := st.SaveProviderConfig(env); err != nil {
				return fmt.Errorf("import model settings from the environment: %w", err)
			}
			log.Printf("copied the model settings from %sPROVIDER_* into the app as an API engine; change it in Settings → engines from now on (the variables can go)", brand.EnvPrefix)
		}
	}
	return nil
}

// envDuration reads a duration such as 30s or 1500ms from the environment (0 when unset or "0").
func envDuration(name string) (time.Duration, error) {
	v := os.Getenv(name)
	if v == "" || v == "0" {
		return 0, nil
	}
	d, err := time.ParseDuration(v)
	if err != nil || d < 0 {
		return 0, fmt.Errorf("%s=%q: want a duration such as 10s or 1500ms", name, v)
	}
	return d, nil
}

func envOr(name, def string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return def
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
	noUpdate := fs.Bool("no-auto-update", false, "keep this program when the control plane offers a newer one")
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
		ensureDataTempDir(*dir)
		cfg, err := space.LoadConfig(*dir)
		if err != nil {
			return err
		}
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		keys, errs := plugin.RegisterEngines(*dir)
		for _, e := range errs {
			log.Printf("plugin not loaded: %v", e)
		}
		if len(keys) > 0 {
			log.Printf("plugin engines: %s", strings.Join(keys, ", "))
		}
		n := &space.Node{Dir: *dir, Cfg: cfg, Version: Version, Build: spacebuild.ID(), NoAutoUpdate: *noUpdate || cfg.NoAutoUpdate}
		err = n.Run(ctx)
		switch {
		case errors.Is(err, space.ErrRemoved):
			// Exit 0: a service manager should not keep restarting a space that no longer exists.
			log.Print(err)
			return nil
		case errors.Is(err, space.ErrRestart):
			// The program on disk is the new version: run it in this process.
			stop()
			return space.Restart()
		}
		return err
	}
	return fmt.Errorf("unknown space command %q", args[0])
}

func recipeCmd(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("usage: %s recipe validate [file] | recipe preview-check --repo URL --target BRANCH", brand.Binary)
	}
	switch args[0] {
	case "validate":
		file := flow.RecipePath
		if len(args) > 2 {
			return fmt.Errorf("usage: %s recipe validate [file]", brand.Binary)
		}
		if len(args) == 2 {
			file = args[1]
		}
		return space.ValidateRecipe(file)
	case "preview-check":
		fs := flag.NewFlagSet("recipe preview-check", flag.ContinueOnError)
		repo := fs.String("repo", "", "project repository URL")
		target := fs.String("target", "", "project target branch")
		if err := fs.Parse(args[1:]); err != nil {
			return err
		}
		if *repo == "" || *target == "" || fs.NArg() != 0 {
			return fmt.Errorf("usage: %s recipe preview-check --repo URL --target BRANCH", brand.Binary)
		}
		ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
		defer stop()
		ctx, cancel := context.WithTimeout(ctx, 20*time.Minute)
		defer cancel()
		msg, err := space.CheckTargetPreview(ctx, *repo, *target)
		if err == nil {
			fmt.Println(msg)
		}
		return err
	default:
		return fmt.Errorf("unknown recipe command %q", args[0])
	}
}

func projectCmd(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("usage: %s project add <id> --repo URL | project assign <project> <space> | project backfill-t97 <project>", brand.Binary)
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
	case "status":
		if len(pos) != 1 {
			return fmt.Errorf("usage: %s project status <project>", brand.Binary)
		}
		status, err := st.Status(pos[0])
		if err != nil {
			return err
		}
		enc := json.NewEncoder(os.Stdout)
		enc.SetIndent("", "  ")
		return enc.Encode(status)
	case "backfill-t97":
		if len(pos) != 1 {
			return fmt.Errorf("usage: %s project backfill-t97 <project> [--data DIR]", brand.Binary)
		}
		return st.BackfillT97(pos[0])
	case "assign":
		if len(pos) != 2 {
			return fmt.Errorf("usage: %s project assign <project> <space>", brand.Binary)
		}
		return st.AssignSpace(pos[0], pos[1])
	}
	return fmt.Errorf("unknown project command %q", args[0])
}

func pluginCmd(args []string) error {
	if len(args) == 0 {
		return fmt.Errorf("usage: %s plugin add <dir|git-url> [--yes] | list | remove <name>", brand.Binary)
	}
	fs := flag.NewFlagSet("plugin", flag.ExitOnError)
	dir := dataDir(fs)
	yes := fs.Bool("yes", false, "grant the permissions the plugin asks for without asking")
	pos := splitFlags(fs, args[1:])
	root := filepath.Join(*dir, "plugins")
	switch args[0] {
	case "list":
		ps, errs := plugin.Installed(*dir)
		for _, p := range ps {
			m := p.Manifest
			fmt.Printf("%s %s  %s engine %q  secrets=%v network=%v\n", m.Name, m.Version, m.Side, m.Engine.Key, m.Permissions.Secrets, m.Permissions.Network)
		}
		for _, e := range errs {
			fmt.Printf("(broken) %v\n", e)
		}
		return nil
	case "remove":
		if len(pos) != 1 || !regexp.MustCompile(`^[a-z0-9-]+$`).MatchString(pos[0]) {
			return fmt.Errorf("usage: %s plugin remove <name>", brand.Binary)
		}
		return os.RemoveAll(filepath.Join(root, pos[0]))
	case "add":
		if len(pos) != 1 {
			return fmt.Errorf("usage: %s plugin add <dir|git-url> [--yes]", brand.Binary)
		}
		src := pos[0]
		tmp, err := os.MkdirTemp(*dir, "plugin-")
		if err != nil {
			return err
		}
		defer os.RemoveAll(tmp)
		if strings.Contains(src, "://") || strings.HasPrefix(src, "git@") {
			if out, err := exec.Command("git", "clone", "-q", "--depth", "1", src, filepath.Join(tmp, "p")).CombinedOutput(); err != nil {
				return fmt.Errorf("git clone: %v %s", err, out)
			}
		} else if out, err := exec.Command("cp", "-R", src, filepath.Join(tmp, "p")).CombinedOutput(); err != nil {
			return fmt.Errorf("copy: %v %s", err, out)
		}
		m, err := plugin.Load(filepath.Join(tmp, "p"))
		if err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "plugin %s %s: %s engine %q\n", m.Name, m.Version, m.Side, m.Engine.Key)
		fmt.Fprintf(os.Stderr, "  asks for: network=%v, secrets=%v\n", m.Permissions.Network, m.Permissions.Secrets)
		if !*yes {
			fmt.Fprint(os.Stderr, "grant these permissions and install? [y/N] ")
			line, _ := bufio.NewReader(os.Stdin).ReadString('\n')
			if !strings.EqualFold(strings.TrimSpace(line), "y") {
				return fmt.Errorf("not installed")
			}
		}
		if err := os.MkdirAll(root, 0o700); err != nil {
			return err
		}
		dst := filepath.Join(root, m.Name)
		os.RemoveAll(dst)
		if err := os.Rename(filepath.Join(tmp, "p"), dst); err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "installed; restart `%s space run` to load it, then give a bot the engine %q\n", brand.Binary, m.Engine.Key)
		return nil
	}
	return fmt.Errorf("unknown plugin command %q", args[0])
}

func botCmd(args []string) error {
	if len(args) == 0 || args[0] != "add" {
		return fmt.Errorf("usage: %s bot add <project> --role dev|design|verify [--space ID] --engine KEY --name NAME", brand.Binary)
	}
	fs := flag.NewFlagSet("bot", flag.ExitOnError)
	dir := dataDir(fs)
	role := fs.String("role", "dev", "dev, design or verify")
	eng := fs.String("engine", "claude", "engine key (built-in or a plugin engine a space reports)")
	spaceID := fs.String("space", "", "space ID for the engine binding")
	name := fs.String("name", "", "display name")
	pos := splitFlags(fs, args[1:])
	if len(pos) != 1 || *name == "" {
		return fmt.Errorf("usage: %s bot add <project> --role dev|design|verify --engine KEY --name NAME", brand.Binary)
	}
	st, err := openStore(*dir)
	if err != nil {
		return err
	}
	defer st.Close()
	var b *model.Bot
	if *spaceID == "" {
		b, err = st.AddBot(pos[0], *role, *name, *eng)
	} else {
		b, err = st.AddBoundBot(pos[0], *role, *name, *spaceID, *eng)
	}
	if err != nil {
		return err
	}
	fmt.Fprintf(os.Stderr, "bot %s added (%s, engine %s)\n", b.ID, b.Role, *eng)
	return nil
}

func healthcheck(args []string) error {
	base := "http://127.0.0.1:8740"
	if len(args) > 0 {
		base = strings.TrimRight(args[0], "/")
	}
	c := &http.Client{Timeout: 3 * time.Second}
	res, err := c.Get(base + "/healthz")
	if err != nil {
		return err
	}
	res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("healthz: %s", res.Status)
	}
	return nil
}

// ensureDataTempDir keeps temporary files and Go build/test binaries inside <dataDir>/tmp when
// TMPDIR/GOTMPDIR are not explicitly configured, avoiding restricted or noexec /tmp mounts.
func ensureDataTempDir(dataDir string) {
	if dataDir == "" {
		return
	}
	tmp := filepath.Join(dataDir, "tmp")
	if os.MkdirAll(tmp, 0o755) != nil {
		return
	}
	if os.Getenv("TMPDIR") == "" {
		os.Setenv("TMPDIR", tmp)
	}
	if os.Getenv("GOTMPDIR") == "" {
		os.Setenv("GOTMPDIR", tmp)
	}
}
