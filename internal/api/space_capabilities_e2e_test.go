package api_test

import (
	"bytes"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/store"
)

// cadora: T-899 C1
// cadora: T-899 C2
// cadora: T-899 C3
func TestSpaceCapabilityAbnormalExternalRequestsE2E(t *testing.T) {
	t.Setenv("CADORA_SPACE_AUTO_UPDATE", "")

	withoutJourney := []string{
		store.FeatureAutoUpdate,
		store.FeatureDesignCode,
		store.FeatureInvestigate,
		store.FeaturePlan,
		store.FeatureProbe,
		store.FeatureResolve,
		store.FeatureSiteAudit,
		store.FeatureSync,
	}
	fullCapabilities := append(append([]string(nil), withoutJourney...), store.FeatureJourney)

	cases := []struct {
		name         string
		featuresJSON string
		wantUpdate   bool
		wantLog      bool
	}{
		{
			name:         "empty capabilities",
			featuresJSON: `[]`,
			wantUpdate:   true,
		},
		{
			name:         "unparseable capabilities",
			featuresJSON: `17`,
			wantUpdate:   true,
			wantLog:      true,
		},
		{
			name:         "missing journey capability",
			featuresJSON: mustJSON(t, withoutJourney),
			wantUpdate:   true,
		},
		{
			name:         "complete current capabilities",
			featuresJSON: mustJSON(t, fullCapabilities),
			wantUpdate:   false,
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			srv, token := startCapabilityTestAPIServer(t)

			var logs bytes.Buffer
			prevLog := log.Writer()
			log.SetOutput(&logs)
			t.Cleanup(func() { log.SetOutput(prevLog) })

			detected := map[string]json.RawMessage{
				"os":       json.RawMessage(mustJSON(t, runtime.GOOS)),
				"arch":     json.RawMessage(mustJSON(t, runtime.GOARCH)),
				"revision": json.RawMessage(mustJSON(t, store.SpaceRevision)),
				"features": json.RawMessage(tc.featuresJSON),
			}
			payload := map[string]any{
				"version":  "v1",
				"detected": detected,
			}

			req, err := http.NewRequest(http.MethodPost, srv.URL+"/space/v1/hello", bytes.NewReader(mustJSONBytes(t, payload)))
			if err != nil {
				t.Fatalf("build hello request: %v", err)
			}
			req.Header.Set("Authorization", "Bearer "+token)
			req.Header.Set("Content-Type", "application/json")

			resp, err := srv.Client().Do(req)
			if err != nil {
				t.Fatalf("send hello request: %v", err)
			}
			defer resp.Body.Close()

			body, err := io.ReadAll(resp.Body)
			if err != nil {
				t.Fatalf("read hello response: %v", err)
			}
			if resp.StatusCode != http.StatusOK {
				t.Fatalf("hello status = %d, want 200; body = %s", resp.StatusCode, string(body))
			}

			var reply store.HelloReply
			if err := json.Unmarshal(body, &reply); err != nil {
				t.Fatalf("decode hello reply: %v; body = %s", err, string(body))
			}

			if tc.wantUpdate {
				if reply.Update == nil {
					t.Fatalf("expected update offer when %s, got nil (body=%s)", tc.name, string(body))
				}
				if reply.Update.Revision != store.SpaceRevision || reply.Update.URL == "" {
					t.Fatalf("unexpected update offer = %+v, want revision %d with download URL", reply.Update, store.SpaceRevision)
				}
			} else if reply.Update != nil {
				t.Fatalf("expected no update offer for complete capabilities, got %+v", reply.Update)
			}

			if tc.wantLog {
				logText := strings.ToLower(logs.String())
				if !strings.Contains(logText, "capabilit") || !strings.Contains(logText, "outdated") {
					t.Fatalf("expected readable capability error log, got %q", logs.String())
				}
			}
		})
	}
}

func startCapabilityTestAPIServer(t *testing.T) (*httptest.Server, string) {
	t.Helper()

	st, err := store.Open(filepath.Join(t.TempDir(), "data.db"))
	if err != nil {
		t.Fatalf("open store: %v", err)
	}
	t.Cleanup(func() { _ = st.Close() })

	dataDir := t.TempDir()
	releasesDir := filepath.Join(dataDir, "releases")
	if err := os.MkdirAll(releasesDir, 0o755); err != nil {
		t.Fatalf("mkdir releases: %v", err)
	}
	binPath := filepath.Join(releasesDir, "cadora-"+runtime.GOOS+"-"+runtime.GOARCH)
	if err := os.WriteFile(binPath, []byte("#!/bin/sh\necho test-binary\n"), 0o755); err != nil {
		t.Fatalf("write release binary: %v", err)
	}

	srv := httptest.NewServer((&api.Server{
		Store:   st,
		Events:  events.New(),
		DataDir: dataDir,
		Version: "v2",
	}).Handler(nil))
	t.Cleanup(srv.Close)

	invite, err := st.CreateInvite()
	if err != nil {
		t.Fatalf("create invite: %v", err)
	}
	joinBody := mustJSONBytes(t, map[string]any{
		"invite": invite,
		"name":   "e2e-capability-space",
		"slots":  1,
	})
	resp, err := srv.Client().Post(srv.URL+"/space/v1/join", "application/json", bytes.NewReader(joinBody))
	if err != nil {
		t.Fatalf("join space over HTTP: %v", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		raw, _ := io.ReadAll(resp.Body)
		t.Fatalf("join status = %d, body = %s", resp.StatusCode, string(raw))
	}
	var joined struct {
		SpaceID string `json:"spaceId"`
		Token   string `json:"token"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&joined); err != nil {
		t.Fatalf("decode join response: %v", err)
	}
	if joined.Token == "" {
		t.Fatal("join response returned empty space token")
	}
	return srv, joined.Token
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	return string(mustJSONBytes(t, v))
}

func mustJSONBytes(t *testing.T, v any) []byte {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatalf("marshal json: %v", err)
	}
	return b
}
