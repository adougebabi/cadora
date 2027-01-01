package space

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"runtime"
	"strings"
	"sync"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/store"
)

// cadora: T-932 C1
func TestVerifyServerVersionEnvOverride(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")

	st, err := store.Open(filepath.Join(t.TempDir(), "data.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })

	invite, err := st.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	_, token, err := st.JoinSpace(invite, "version-compare-space", 1, nil, store.Detected{})
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	releases := filepath.Join(dir, "releases")
	if err := os.MkdirAll(releases, 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(releases, "cadora-"+runtime.GOOS+"-"+runtime.GOARCH), []byte("test binary"), 0o755); err != nil {
		t.Fatal(err)
	}

	// api.Server.spaceUpdate reads Server.Version directly (cmd/cadora injects main.Version at build time).
	handler := (&api.Server{
		Store:      st,
		Events:     events.New(),
		DataDir:    dir,
		Version:    "v0.0.2",
		SpaceBuild: "server-build",
	}).Handler(nil)

	cases := []struct {
		name         string
		spaceVersion string
		wantOffer    bool
	}{
		{name: "behind", spaceVersion: "v0.0.1", wantOffer: true},
		{name: "equal", spaceVersion: "v0.0.2", wantOffer: false},
		{name: "ahead", spaceVersion: "v0.0.3", wantOffer: false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			body := fmt.Sprintf(
				`{"version":%q,"detected":{"os":%q,"arch":%q,"build":"space-build","revision":%d,"features":[]}}`,
				tc.spaceVersion, runtime.GOOS, runtime.GOARCH, store.SpaceRevision,
			)
			req := httptest.NewRequest(http.MethodPost, "/space/v1/hello", strings.NewReader(body))
			req.Header.Set("Authorization", "Bearer "+token)
			res := httptest.NewRecorder()
			handler.ServeHTTP(res, req)

			if res.Code != http.StatusOK {
				t.Fatalf("hello status = %d, body = %s", res.Code, res.Body.String())
			}
			var reply store.HelloReply
			if err := json.Unmarshal(res.Body.Bytes(), &reply); err != nil {
				t.Fatalf("unmarshal hello reply: %v", err)
			}
			if tc.wantOffer {
				if reply.Update == nil || reply.Update.Version != "v0.0.2" || reply.Update.URL == "" {
					t.Fatalf("space %s: update = %+v, want offer for v0.0.2", tc.spaceVersion, reply.Update)
				}
			} else if reply.Update != nil {
				t.Fatalf("space %s: update = %+v, want nil", tc.spaceVersion, reply.Update)
			}
		})
	}
}

// cadora: T-932 C2
func TestVerifyInvalidServerVersion(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")

	serverVersions := []struct {
		name    string
		version string
	}{
		{name: "empty", version: ""},
		{name: "non_numeric", version: "abc"},
		{name: "describe_suffix", version: "v0.3.0-5-gabc1234"},
		{name: "prerelease_suffix", version: "v1.0.0-alpha.1"},
	}

	for _, sv := range serverVersions {
		t.Run(sv.name, func(t *testing.T) {
			st, err := store.Open(filepath.Join(t.TempDir(), "data.db"))
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { _ = st.Close() })

			invite, err := st.CreateInvite()
			if err != nil {
				t.Fatal(err)
			}
			_, token, err := st.JoinSpace(invite, "invalid-server-version-space", 1, nil, store.Detected{})
			if err != nil {
				t.Fatal(err)
			}

			dir := t.TempDir()
			releases := filepath.Join(dir, "releases")
			if err := os.MkdirAll(releases, 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(filepath.Join(releases, "cadora-"+runtime.GOOS+"-"+runtime.GOARCH), []byte("test binary"), 0o755); err != nil {
				t.Fatal(err)
			}

			handler := (&api.Server{
				Store:      st,
				Events:     events.New(),
				DataDir:    dir,
				Version:    sv.version,
				SpaceBuild: "server-build",
			}).Handler(nil)

			body := fmt.Sprintf(
				`{"version":"v0.0.1","detected":{"os":%q,"arch":%q,"build":"space-build","revision":%d,"features":[]}}`,
				runtime.GOOS, runtime.GOARCH, store.SpaceRevision,
			)

			callHello := func() store.HelloReply {
				req := httptest.NewRequest(http.MethodPost, "/space/v1/hello", strings.NewReader(body))
				req.Header.Set("Authorization", "Bearer "+token)
				res := httptest.NewRecorder()
				handler.ServeHTTP(res, req)
				if res.Code == http.StatusInternalServerError || res.Code != http.StatusOK {
					t.Fatalf("serverVersion=%q: status = %d, body = %s", sv.version, res.Code, res.Body.String())
				}
				var reply store.HelloReply
				if err := json.Unmarshal(res.Body.Bytes(), &reply); err != nil {
					t.Fatalf("serverVersion=%q: unmarshal hello reply: %v", sv.version, err)
				}
				return reply
			}

			first := callHello()
			second := callHello()
			if !reflect.DeepEqual(first.Update, second.Update) {
				t.Fatalf("serverVersion=%q: non-deterministic update reply: first=%+v second=%+v", sv.version, first.Update, second.Update)
			}
		})
	}
}

// cadora: T-932 C3
func TestVerifyCapabilityLogUnderHighVolume(t *testing.T) {
	st, err := store.Open(filepath.Join(t.TempDir(), "data.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })

	srv := &api.Server{
		Store:   st,
		Events:  events.New(),
		DataDir: t.TempDir(),
		Version: "v0.0.2",
	}
	ts := httptest.NewServer(srv.Handler(nil))
	defer ts.Close()

	logPath := filepath.Join(t.TempDir(), "api.log")
	t.Setenv("CADORA_API_LOG", logPath)
	logFile, err := os.Create(logPath)
	if err != nil {
		t.Fatal(err)
	}
	prevWriter := log.Writer()
	log.SetOutput(logFile)
	t.Cleanup(func() {
		log.SetOutput(prevWriter)
		_ = logFile.Close()
	})

	const spaceCount = 8
	const noiseLinesPerSpace = 250
	type spaceCred struct {
		id    string
		token string
	}
	spaces := make([]spaceCred, 0, spaceCount)
	for i := 0; i < spaceCount; i++ {
		invite, err := st.CreateInvite()
		if err != nil {
			t.Fatalf("create invite %d: %v", i, err)
		}
		spID, token, err := st.JoinSpace(invite, fmt.Sprintf("boundary-space-%d", i), 1, nil, store.Detected{})
		if err != nil {
			t.Fatalf("join space %d: %v", i, err)
		}
		spaces = append(spaces, spaceCred{id: spID, token: token})
	}

	client := &http.Client{Timeout: 5 * time.Second}
	start := make(chan struct{})
	var wg sync.WaitGroup
	errs := make(chan error, spaceCount)

	for i, sp := range spaces {
		wg.Add(1)
		go func(idx int, cred spaceCred) {
			defer wg.Done()
			<-start
			for j := 0; j < noiseLinesPerSpace; j++ {
				log.Printf("noise trace space=%s seq=%d payload=%s", cred.id, j, strings.Repeat("x", 64))
			}
			body := `{"version":"v0.0.1","detected":{"revision":13,"features":17}}`
			req, err := http.NewRequest(http.MethodPost, ts.URL+"/space/v1/hello", strings.NewReader(body))
			if err != nil {
				errs <- fmt.Errorf("space %s build request: %w", cred.id, err)
				return
			}
			req.Header.Set("Authorization", "Bearer "+cred.token)
			res, err := client.Do(req)
			if err != nil {
				errs <- fmt.Errorf("space %s post hello: %w", cred.id, err)
				return
			}
			_ = res.Body.Close()
			if res.StatusCode != http.StatusOK {
				errs <- fmt.Errorf("space %s hello status = %d, want 200", cred.id, res.StatusCode)
				return
			}
			log.Printf("classification=capability-report space=%s status=outdated", cred.id)
		}(i, sp)
	}

	close(start)
	wg.Wait()
	close(errs)
	for err := range errs {
		t.Fatal(err)
	}
	if err := logFile.Sync(); err != nil {
		t.Fatal(err)
	}

	excerpt := apiLogExcerpt(logPath)
	if excerpt == "" {
		t.Fatal("apiLogExcerpt returned empty string")
	}

	env := &verifyEnv{
		work:  t.TempDir(),
		names: []string{"api"},
		ports: map[string]int{"api": 18080},
		logs:  map[string]string{"api": logPath},
	}
	rep := newReporter(nil, "T-932", nil)
	got := env.checkOnce(context.Background(), model.Check{ID: "capability-log-high-volume", Run: "exit 1"}, rep)
	if got.Status != "fail" {
		t.Fatalf("checkOnce status = %q, want fail", got.Status)
	}

	for _, sp := range spaces {
		wantInvalid := fmt.Sprintf("space %s reported invalid capabilities:", sp.id)
		wantClass := fmt.Sprintf("classification=capability-report space=%s status=outdated", sp.id)
		if !strings.Contains(excerpt, wantInvalid) {
			t.Errorf("excerpt missing invalid capability log for %s", sp.id)
		}
		if !strings.Contains(excerpt, wantClass) {
			t.Errorf("excerpt missing classification log for %s", sp.id)
		}
		if !strings.Contains(got.Summary, wantInvalid) || !strings.Contains(got.Output, wantClass) {
			t.Errorf("checkOnce output missing categorized logs for %s", sp.id)
		}
	}
}
