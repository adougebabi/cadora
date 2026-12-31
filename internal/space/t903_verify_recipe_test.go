package space

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"testing"
	"time"

	"cadora/internal/flow"
	"cadora/internal/model"
	"cadora/internal/store"
)

// cadora: T-903 C3
func TestVerifyRecipeSupportsVersionedServicesAndLogEvidence(t *testing.T) {
	root := filepath.Join("..", "..")
	raw, err := os.ReadFile(filepath.Join(root, flow.RecipePath))
	if err != nil {
		t.Fatal(err)
	}
	if regexp.MustCompile(`T-[0-9]{2,}`).Match(raw) {
		t.Error("shared recipe contains a task-specific reference")
	}
	recipe, err := parseRecipe(raw)
	if err != nil {
		t.Fatal(err)
	}
	var services []Service
	for _, svc := range recipe.Services {
		if svc.Name == "api" {
			services = append(services, svc)
		}
	}
	if len(services) != 1 {
		t.Fatal("shared recipe must provide one real API service")
	}
	// The recipe supplies its own defaults even if the host disabled updates.
	t.Setenv("CADORA_VERIFY_SERVER_VERSION", "")
	t.Setenv("CADORA_VERIFY_SPACE_AUTO_UPDATE", "")
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "off")
	env, dir, buildDir := startVerifyRecipeAPI(t, services[0])
	vars := env.serviceVars()
	spaceID := verifyRecipeUpdateOffers(t, vars["BASE_URL_API"], buildDir, "v0.0.2")

	logPath := vars["SERVICE_LOG_API"]
	if filepath.Dir(logPath) != dir {
		t.Fatalf("SERVICE_LOG_API = %q, want a live log in the evidence directory", logPath)
	}
	want := "space " + spaceID + " reported invalid capabilities"
	for deadline := time.Now().Add(3 * time.Second); ; time.Sleep(20 * time.Millisecond) {
		raw, err := os.ReadFile(logPath)
		if err != nil {
			t.Fatal(err)
		}
		for _, line := range strings.Split(string(raw), "\n") {
			if strings.Contains(line, want) {
				t.Log(line)
				return
			}
		}
		if time.Now().After(deadline) {
			t.Fatalf("service log is missing %q", want)
		}
	}
}

// A verifier reads service commands from the target branch. Its plain Go build
// must be able to serve a demo release while the recipe change is under review.
func TestVerifyRecipePlainDemoBuildOffersDownload(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")
	t.Setenv("CADORA_RELEASES", "")
	svc := Service{
		Name: "api", Health: "/healthz", Timeout: 300,
		Start: `D="$HOME/.cache/cadora-verify/{{port:api}}" && mkdir -p "$D" &&
			go build -o "$D/cadora" ./cmd/cadora &&
			printf 'verify-password-123\n' | "$D/cadora" user set-password verify --data "$D/data" &&
			exec "$D/cadora" server --seed demo --data "$D/data" --addr 127.0.0.1:{{port:api}}`,
	}
	env, _, buildDir := startVerifyRecipeAPI(t, svc)
	verifyRecipeUpdateOffers(t, env.serviceVars()["BASE_URL_API"], buildDir, "")
}

func startVerifyRecipeAPI(t *testing.T, svc Service) (*verifyEnv, string, string) {
	t.Helper()
	dir := t.TempDir()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Minute)
	t.Cleanup(cancel)
	env, broken := startEnv(ctx, filepath.Join("..", ".."), &Recipe{Services: []Service{svc}}, &reporter{}, EvidenceDirEnv+"="+dir)
	buildDir := filepath.Join(os.Getenv("HOME"), ".cache", "cadora-verify", strconv.Itoa(env.ports["api"]))
	t.Cleanup(func() { os.RemoveAll(buildDir) })
	t.Cleanup(env.stop)
	if broken != nil {
		t.Fatalf("shared recipe startup: %+v", broken)
	}
	return env, dir, buildDir
}

func verifyRecipeUpdateOffers(t *testing.T, base, buildDir, wantVersion string) string {
	t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Jar: jar, Timeout: 15 * time.Second}
	var session store.Session
	verifyRecipePost(t, client, base+"/api/v1/login", nil, `{"user":"verify","password":"verify-password-123"}`, &session)
	res, err := client.Get(base + "/api/v1/me")
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	var me struct{ Version string }
	if err := json.NewDecoder(res.Body).Decode(&me); err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusOK || me.Version == "" || me.Version == "dev" {
		t.Errorf("GET /api/v1/me returned HTTP %d, version %q", res.StatusCode, me.Version)
	}
	if wantVersion != "" && me.Version != wantVersion {
		t.Errorf("running server version = %q, want %q", me.Version, wantVersion)
	}
	t.Logf("running server %s on %s/%s", me.Version, runtime.GOOS, runtime.GOARCH)
	var invite struct{ Code string }
	verifyRecipePost(t, client, base+"/api/v1/spaces/invites", map[string]string{"X-CSRF-Token": session.CSRF}, `{}`, &invite)
	var space struct{ SpaceID, Token string }
	verifyRecipePost(t, client, base+"/space/v1/join", nil, fmt.Sprintf(`{"invite":%q,"name":"verify-test","slots":1}`, invite.Code), &space)
	if space.SpaceID == "" || space.Token == "" {
		t.Fatal("live server did not create a space")
	}

	downloadURL := "/download/cadora-" + runtime.GOOS + "-" + runtime.GOARCH
	var offer *store.SpaceUpdate
	for _, tc := range []struct{ name, features string }{
		{"empty", `[]`},
		{"missing journey", `["auto-update","design-code","investigate","plan-draft","probe","resolve","site-audit","sync"]`},
		{"invalid", `17`},
	} {
		for _, spaceVersion := range []string{"v0.0.1", me.Version, "v0.0.3"} {
			t.Run(tc.name+"/"+spaceVersion, func(t *testing.T) {
				body := fmt.Sprintf(`{"version":%q,"detected":{"os":%q,"arch":%q,"revision":%d,"features":%s}}`,
					spaceVersion, runtime.GOOS, runtime.GOARCH, store.SpaceRevision, tc.features)
				var reply store.HelloReply
				verifyRecipePost(t, client, base+"/space/v1/hello", map[string]string{"Authorization": "Bearer " + space.Token}, body, &reply)
				update := reply.Update
				if spaceVersion != "v0.0.1" {
					if update != nil {
						t.Fatalf("space %s must not receive server %s: %+v", spaceVersion, me.Version, update)
					}
					t.Logf("HTTP 200, no offer for %s", spaceVersion)
					return
				}
				if update == nil || update.Version != me.Version ||
					update.Revision != store.SpaceRevision || update.URL != downloadURL || update.Size <= 0 || update.SHA256 == "" {
					t.Fatalf("update offer = %+v, want downloadable release at revision %d", update, store.SpaceRevision)
				}
				if offer != nil && *offer != *update {
					t.Fatalf("update offer = %+v, want same release as %+v", update, offer)
				}
				offer = update
				t.Logf("HTTP 200 offered %s (revision %d) at %s", update.Version, update.Revision, update.URL)
			})
		}
	}

	t.Run("download", func(t *testing.T) {
		if offer == nil {
			t.Fatal("no update offer to download")
		}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		target := filepath.Join(buildDir, "installed")
		node := &Node{Cfg: &Config{Server: base}, Executable: target}
		if err := node.install(ctx, offer); err != nil {
			t.Fatal(err)
		}
		t.Logf("downloaded %d bytes, verified checksum and executable version %s", offer.Size, offer.Version)
	})
	return space.SpaceID
}

func TestVerifyRecipeAttachesLogsForAnyNamedService(t *testing.T) {
	uploads := make(chan string, 1)
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprintln(w, "ok")
	})
	mux.HandleFunc("PUT /space/v1/runs/V-1/artifacts/{name}", func(w http.ResponseWriter, r *http.Request) {
		data, err := io.ReadAll(r.Body)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		select {
		case uploads <- r.PathValue("name") + "\n" + string(data):
		default:
			t.Error("unexpected duplicate service evidence upload")
		}
		fmt.Fprintln(w, `{"id":"A-1"}`)
	})
	control := httptest.NewServer(mux)
	defer control.Close()
	f := newPrepareFixture(t)
	f.n.Cfg = &Config{Server: control.URL}
	f.n.HTTP = control.Client()
	f.commit(map[string]string{flow.RecipePath: fmt.Sprintf(`services:
  - name: background-worker
    start: printf 'worker stdout\n'; printf 'worker stderr\n' >&2; exec sleep 60
    health: %s/health
    capture_log: true
`, control.URL)})
	f.sh(f.origin, "git checkout -qb work && echo change >> f && git commit -qam change && git checkout -q main")
	spec := store.RunSpec{
		RunID: "V-1", Kind: "verify",
		Repo: store.RepoSpec{URL: f.origin, Target: "main", Branch: "work"},
		Checks: []model.Check{{ID: "worker-log", Run: `test -f "$SERVICE_LOG_BACKGROUND_WORKER" &&
			for try in 1 2 3 4 5; do grep -q 'worker stderr' "$SERVICE_LOG_BACKGROUND_WORKER" && exit 0; sleep 0.1; done; exit 1`}},
	}
	res := f.n.verify(context.Background(), spec, &reporter{})
	if len(res.Checks) != 1 || res.Checks[0].Status != "pass" {
		t.Errorf("live log check failed: %+v", res)
	}
	select {
	case upload := <-uploads:
		if !strings.HasPrefix(upload, "verdict-service-background-worker-") ||
			!strings.Contains(upload, "worker stdout\n") || !strings.Contains(upload, "worker stderr\n") {
			t.Fatalf("unexpected service evidence: %q", upload)
		}
		t.Log(upload)
	default:
		t.Fatal("verification did not attach service evidence")
	}
}

func verifyRecipePost(t *testing.T, client *http.Client, url string, headers map[string]string, body string, out any) {
	t.Helper()
	req, err := http.NewRequest(http.MethodPost, url, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	for name, value := range headers {
		req.Header.Set(name, value)
	}
	res, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		data, _ := io.ReadAll(res.Body)
		t.Fatalf("POST %s: HTTP %d: %s", req.URL.Path, res.StatusCode, data)
	}
	if out != nil {
		if err := json.NewDecoder(res.Body).Decode(out); err != nil {
			t.Fatal(err)
		}
	}
}
