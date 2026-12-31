package space_test

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"testing"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/store"
)

type spaceCred struct {
	id    string
	token string
}

type syncLogBuffer struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (b *syncLogBuffer) Write(p []byte) (int, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.Write(p)
}

func (b *syncLogBuffer) String() string {
	b.mu.Lock()
	defer b.mu.Unlock()
	return b.buf.String()
}

func verifyBoundaryServer(t *testing.T, serverVersion string, numSpaces int) (http.Handler, []spaceCred) {
	t.Helper()
	st, err := store.Open(filepath.Join(t.TempDir(), "data.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = st.Close() })

	creds := make([]spaceCred, 0, numSpaces)
	for i := 0; i < numSpaces; i++ {
		invite, err := st.CreateInvite()
		if err != nil {
			t.Fatal(err)
		}
		id, token, err := st.JoinSpace(invite, fmt.Sprintf("boundary-space-%d", i), 1, nil, store.Detected{})
		if err != nil {
			t.Fatal(err)
		}
		creds = append(creds, spaceCred{id: id, token: token})
	}

	dir := t.TempDir()
	releases := filepath.Join(dir, "releases")
	if err := os.MkdirAll(releases, 0o755); err != nil {
		t.Fatal(err)
	}
	binName := fmt.Sprintf("cadora-%s-%s", runtime.GOOS, runtime.GOARCH)
	if err := os.WriteFile(filepath.Join(releases, binName), []byte("test binary"), 0o755); err != nil {
		t.Fatal(err)
	}

	handler := (&api.Server{
		Store:   st,
		Events:  events.New(),
		DataDir: dir,
		Version: serverVersion,
	}).Handler(nil)
	return handler, creds
}

func postSpaceHello(t *testing.T, handler http.Handler, token, spaceVersion, detectedJSON string) store.HelloReply {
	t.Helper()
	body := fmt.Sprintf(`{"version":%q,"detected":%s}`, spaceVersion, detectedJSON)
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
	return reply
}

// cadora: T-915 C1
func TestVerifyServerVersionEnvOverride(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")
	t.Setenv("CADORA_VERIFY_SERVER_VERSION", "v0.0.2")

	// Note: api.Server reads Version from its struct field (set from main.Version at build time)
	// rather than reading CADORA_VERIFY_SERVER_VERSION directly; pass the env value here to verify
	// server version comparison behavior for behind / equal / ahead space versions.
	serverVersion := os.Getenv("CADORA_VERIFY_SERVER_VERSION")
	if serverVersion != "v0.0.2" {
		t.Fatalf("CADORA_VERIFY_SERVER_VERSION = %q, want v0.0.2", serverVersion)
	}

	outdatedDetected := fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":[]}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision)

	cases := []struct {
		name         string
		spaceVersion string
		wantOffer    bool
	}{
		{name: "space_behind_server", spaceVersion: "v0.0.1", wantOffer: true},
		{name: "space_equal_server", spaceVersion: "v0.0.2", wantOffer: false},
		{name: "space_ahead_server", spaceVersion: "v0.0.3", wantOffer: false},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			handler, creds := verifyBoundaryServer(t, serverVersion, 1)
			reply := postSpaceHello(t, handler, creds[0].token, tc.spaceVersion, outdatedDetected)
			if tc.wantOffer {
				if reply.Update == nil || reply.Update.Version != serverVersion || reply.Update.Revision != store.SpaceRevision {
					t.Fatalf("space %s vs server %s: update = %+v, want offer for %s rev %d",
						tc.spaceVersion, serverVersion, reply.Update, serverVersion, store.SpaceRevision)
				}
			} else if reply.Update != nil {
				t.Fatalf("space %s vs server %s: update = %+v, want nil", tc.spaceVersion, serverVersion, reply.Update)
			}
		})
	}
}

// cadora: T-915 C2
func TestVerifyInvalidServerVersion(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")

	outdatedDetected := fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":[]}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision)

	cases := []struct {
		name          string
		serverVersion string
		spaceVersion  string
	}{
		{name: "empty_server_version", serverVersion: "", spaceVersion: "v0.0.1"},
		{name: "non_numeric_server_version", serverVersion: "not-a-version", spaceVersion: "v0.0.1"},
		{name: "prerelease_server_version_no_downgrade_equal_core", serverVersion: "v0.0.2-rc.1", spaceVersion: "v0.0.2"},
		{name: "prerelease_server_version_no_downgrade_higher_space", serverVersion: "v0.0.2-rc.1", spaceVersion: "v0.0.3"},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			defer func() {
				if r := recover(); r != nil {
					t.Fatalf("unexpected panic for serverVersion=%q: %v", tc.serverVersion, r)
				}
			}()

			handler, creds := verifyBoundaryServer(t, tc.serverVersion, 1)
			reply := postSpaceHello(t, handler, creds[0].token, tc.spaceVersion, outdatedDetected)
			if reply.Update != nil {
				t.Fatalf("serverVersion=%q spaceVersion=%q: update = %+v, want nil (no downloadable update package)",
					tc.serverVersion, tc.spaceVersion, reply.Update)
			}
		})
	}
}

// cadora: T-915 C3
func TestVerifyCapabilityLogUnderHighVolume(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")

	const (
		numSpaces        = 8
		requestsPerSpace = 25
	)

	handler, creds := verifyBoundaryServer(t, "v0.0.2", numSpaces)
	var logs syncLogBuffer
	prevWriter := log.Writer()
	log.SetOutput(&logs)
	t.Cleanup(func() { log.SetOutput(prevWriter) })

	invalidDetected := fmt.Sprintf(`{"os":%q,"arch":%q,"revision":%d,"features":17}`, runtime.GOOS, runtime.GOARCH, store.SpaceRevision)

	var wg sync.WaitGroup
	errs := make(chan error, numSpaces*requestsPerSpace)

	for _, cred := range creds {
		cred := cred
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < requestsPerSpace; i++ {
				body := fmt.Sprintf(`{"version":"v0.0.1","detected":%s}`, invalidDetected)
				req := httptest.NewRequest(http.MethodPost, "/space/v1/hello", strings.NewReader(body))
				req.Header.Set("Authorization", "Bearer "+cred.token)
				res := httptest.NewRecorder()
				handler.ServeHTTP(res, req)
				if res.Code != http.StatusOK {
					errs <- fmt.Errorf("space %s req %d: status = %d, body = %s", cred.id, i, res.Code, res.Body.String())
					return
				}
			}
		}()
	}
	wg.Wait()
	close(errs)

	for err := range errs {
		t.Fatal(err)
	}

	captured := logs.String()
	lines := strings.Split(captured, "\n")
	for _, cred := range creds {
		marker := fmt.Sprintf("space %s reported invalid capabilities:", cred.id)
		count := 0
		for _, line := range lines {
			if strings.Contains(line, marker) && strings.Contains(line, "invalid capabilities") {
				count++
			}
		}
		if count != requestsPerSpace {
			t.Fatalf("space %s: capability log count = %d, want %d (no loss or overwrite)", cred.id, count, requestsPerSpace)
		}
	}
}
