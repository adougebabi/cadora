package api_test

import (
	"archive/tar"
	"bytes"
	"compress/gzip"
	"io"
	"net/http"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

func tarGz(t *testing.T, files map[string]string) []byte {
	t.Helper()
	var buf bytes.Buffer
	gz := gzip.NewWriter(&buf)
	tw := tar.NewWriter(gz)
	for name, body := range files {
		tw.WriteHeader(&tar.Header{Name: name, Mode: 0o644, Size: int64(len(body)), Typeflag: tar.TypeReg})
		tw.Write([]byte(body))
	}
	tw.Close()
	gz.Close()
	return buf.Bytes()
}

// A code-mode design's static build can be clicked through: the prototype gets a preview URL under an
// unguessable token, served without a session, sandboxed, and readable by module scripts (CORS).
func TestCodeDesignClickablePreview(t *testing.T) {
	c := setup(t)
	c.login()
	if _, err := c.store.CreateProject("site", "Site", "https://github.com/you/app.git", "main"); err != nil {
		t.Fatal(err)
	}
	if code, _, _ := c.do("PATCH", "/api/v1/projects/site/settings", `{"designMode":"code"}`); code != 200 {
		t.Fatalf("code mode: %d", code)
	}
	inv, _ := c.store.CreateInvite()
	sp, _, err := c.store.JoinSpace(inv, "mac", 2, nil, store.Detected{CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}, Features: []string{store.FeatureDesignCode}})
	if err != nil {
		t.Fatal(err)
	}
	c.store.AssignSpace("site", sp)
	dev, err := c.store.CreateTask("site", store.NewTask{Title: "改版", Bot: "site-dev-1", Design: true})
	if err != nil {
		t.Fatal(err)
	}
	spec, err := c.store.NextRun(sp)
	if err != nil || spec == nil {
		t.Fatalf("design run: %+v %v", spec, err)
	}
	site, err := c.store.AddArtifact(sp, spec.RunID, "site.tar.gz", tarGz(t, map[string]string{
		"index.html":       `<div id="root"></div><script type="module" crossorigin src="./assets/app.js"></script>`,
		"assets/app.js":    `console.log("hi")`,
		"assets/style.css": `body{}`,
	}))
	if err != nil {
		t.Fatal(err)
	}
	if err := c.store.FinishRun(sp, spec.RunID, store.RunResult{Outcome: "succeeded", Summary: "做好了", Branch: spec.Repo.Branch, HeadSHA: "abc1234", Commits: 1, Pushed: true,
		Screenshots: []model.Screenshot{{Name: "group", Viewport: 375, Path: "/#/p/site/group", ArtifactID: "A-1"}}, SiteArtifact: site}); err != nil {
		t.Fatal(err)
	}
	d, _ := c.store.Task(dev.Deps[0])
	_, proto, _ := c.do("GET", "/api/v1/prototypes/"+d.PrototypeID, "")
	if shots, _ := proto["screenshots"].([]any); len(shots) != 1 || shots[0].(map[string]any)["path"] != "/#/p/site/group" {
		t.Fatalf("screenshots do not say which page they show: %v", proto["screenshots"])
	}
	url, _ := proto["siteUrl"].(string)
	if !strings.HasPrefix(url, store.SitePath) || !strings.HasSuffix(url, "/index.html") || len(url) < len(store.SitePath)+20 {
		t.Fatalf("siteUrl = %q", url)
	}
	_, _, msgs := c.do("GET", "/api/v1/conversations/group:site/messages", "")
	if card, _ := msgs[len(msgs)-1].(map[string]any); card["site"] != true {
		t.Fatalf("prototype card does not say it is clickable: %v", card)
	}

	get := func(path string) (*http.Response, string) {
		res, err := http.Get(c.base + path) // no session: a sandboxed page sends no cookie
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		b, _ := io.ReadAll(res.Body)
		return res, string(b)
	}
	res, body := get(url)
	csp := res.Header.Get("Content-Security-Policy")
	if res.StatusCode != 200 || !strings.Contains(body, `id="root"`) || !strings.HasPrefix(csp, "sandbox allow-scripts;") || strings.Contains(csp, "allow-same-origin") || res.Header.Get("X-Frame-Options") != "SAMEORIGIN" {
		t.Fatalf("index: %d %q csp=%q xfo=%q", res.StatusCode, body, csp, res.Header.Get("X-Frame-Options"))
	}
	res, body = get(strings.TrimSuffix(url, "index.html") + "assets/app.js")
	if res.StatusCode != 200 || body != `console.log("hi")` || res.Header.Get("Access-Control-Allow-Origin") != "*" || !strings.Contains(res.Header.Get("Content-Type"), "javascript") {
		t.Fatalf("script: %d %q %v", res.StatusCode, body, res.Header)
	}
	for _, bad := range []string{store.SitePath + "not-a-token/index.html", strings.TrimSuffix(url, "index.html") + "../../../etc/passwd", strings.TrimSuffix(url, "index.html") + ".unpacked"} {
		if res, _ := get(bad); res.StatusCode == 200 {
			t.Errorf("%s = 200", bad)
		}
	}
}
