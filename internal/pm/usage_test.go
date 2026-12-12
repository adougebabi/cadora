package pm_test

import (
	"database/sql"
	"io"
	"net/http"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/pm"
	"cadora/internal/provider"
	"cadora/internal/store"
)

type cachedResponse struct{}

func (cachedResponse) RoundTrip(*http.Request) (*http.Response, error) {
	const body = `{"choices":[{"message":{"role":"assistant","content":"收到"}}],"usage":{"prompt_tokens":100,"completion_tokens":7,"prompt_tokens_details":{"cached_tokens":80}}}`
	return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(body))}, nil
}

func TestPMRecordsCachedTokens(t *testing.T) {
	path := filepath.Join(t.TempDir(), "pm.db")
	st, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if _, err := st.CreateProject("demo", "Demo", "file:///none.git", "main"); err != nil {
		t.Fatal(err)
	}
	a := pm.New(st, &provider.OpenAI{BaseURL: "https://example.invalid", Model: "test", HTTP: &http.Client{Transport: cachedResponse{}}})
	say(t, st, a, "pm:demo", "你好", "")
	db, err := sql.Open("sqlite", path)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	var in, out, cached, written int
	if err := db.QueryRow("SELECT tokens_in,tokens_out,tokens_cached,tokens_cache_write FROM usage_ledger WHERE project_id='demo' AND kind='pm'").Scan(&in, &out, &cached, &written); err != nil {
		t.Fatal(err)
	}
	if in != 100 || out != 7 || cached != 80 || written != 0 {
		t.Fatalf("in=%d out=%d cached=%d written=%d", in, out, cached, written)
	}
	if sp, err := st.SpendToday("demo"); err != nil || sp.PMTokens != 107 {
		t.Fatalf("spend = %+v, err = %v", sp, err)
	}
}
