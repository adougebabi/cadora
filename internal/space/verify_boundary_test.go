package space

import (
	"context"
	"fmt"
	"log"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/store"
)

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
