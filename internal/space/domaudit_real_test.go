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
