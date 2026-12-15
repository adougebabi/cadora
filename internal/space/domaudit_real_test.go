package space

import (
	"context"
	"os"
	"testing"
)

// Needs npx and network; run with CADORA_REAL_PLAYWRIGHT=<dir with page-bad.html, page-ok.html>.
func TestAuditPagesReal(t *testing.T) {
	dir := os.Getenv("CADORA_REAL_PLAYWRIGHT")
	if dir == "" {
		t.Skip("set CADORA_REAL_PLAYWRIGHT")
	}
	n := &Node{Dir: t.TempDir()}
	os.MkdirAll(n.Dir+"/space", 0o755)
	got, err := n.auditPages(context.Background(), nil, []pageAudit{
		{Name: "bad", URL: "file://" + dir + "/page-bad.html", Width: 375},
		{Name: "ok", URL: "file://" + dir + "/page-ok.html", Width: 375},
		{Name: "wide", URL: "file://" + dir + "/page-wide.html", Width: 375},
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%+v", domFindings(got))
	if f := domFindings(got); len(f) != 2 {
		t.Fatalf("findings = %v", f)
	}
}

func TestAuditPagesStylesReal(t *testing.T) {
	dir := os.Getenv("CADORA_REAL_PLAYWRIGHT")
	if dir == "" {
		t.Skip("set CADORA_REAL_PLAYWRIGHT")
	}
	n := &Node{Dir: t.TempDir()}
	os.MkdirAll(n.Dir+"/space", 0o755)
	parts := map[string]string{"页头": "header", "缺的": "nav"}
	got, err := n.auditPages(context.Background(), nil, []pageAudit{
		{Name: "群聊", URL: "file://" + dir + "/page-h1.html", Width: 1280, Parts: parts},
		{Name: "设置", URL: "file://" + dir + "/page-h2.html", Width: 1280, Parts: parts},
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Logf("%+v", got)
	if got[0].Styles["页头"]["borderBottomWidth"] != "1px" || got[1].Styles["页头"]["borderBottomWidth"] != "0px" || got[1].Styles["页头"]["height"] != "64px" || got[0].Styles["缺的"] != nil {
		t.Fatalf("styles = %+v", got)
	}
}
