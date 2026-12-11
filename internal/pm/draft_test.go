package pm_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"cadora/internal/pm"
	"cadora/internal/provider"
	"cadora/internal/store"
)

type failing struct{}

func (failing) Name() string { return "failing" }
func (failing) Chat(context.Context, provider.Request) (provider.Response, error) {
	return provider.Response{}, context.DeadlineExceeded
}

// checked joins a space to the demo project and records what it saw in the repository.
func checked(t *testing.T, st *store.Store, facts *store.RepoFacts) {
	t.Helper()
	code, _ := st.CreateInvite()
	id, _, err := st.JoinSpace(code, "laptop", 1, []string{"linux"}, store.Detected{OS: "linux"})
	if err != nil {
		t.Fatal(err)
	}
	if err := st.AssignSpace("demo", id); err != nil {
		t.Fatal(err)
	}
	items := []store.CheckItem{{Key: "read", OK: true}, {Key: "target", OK: true}, {Key: "push", OK: true}}
	if err := st.SaveCheck(id, "demo", items, nil, facts); err != nil {
		t.Fatal(err)
	}
}

var npmRepo = &store.RepoFacts{
	Node: true, PackageManager: "npm", Lockfile: "package-lock.json",
	Tree:  []string{"README.md", "package-lock.json", "package.json", "src/", "src/pages/", "public/"},
	Files: map[string]string{"package.json": `{"scripts":{"dev":"vite","test":"vitest"},"devDependencies":{"vite":"^6"}}`, "README.md": "# demo\n"},
}

// A repository with neither CLAUDE.md nor the direction file: the check says so, PM drafts the direction
// file through propose_knowledge, and nothing is written until it is approved.
func TestDraftDoc(t *testing.T) {
	st, a := setup(t, provider.Mock{})
	if d, _ := st.DocsCheck("demo"); d.State != "none" {
		t.Fatalf("without spaces: %+v", d)
	}
	checked(t, st, npmRepo)
	d, err := st.DocsCheck("demo")
	if err != nil || d.State != "missing" || !d.Node || d.PackageManager != "npm" || d.Lockfile != "package-lock.json" || d.Proposal != nil {
		t.Fatalf("docs check = %+v %v", d, err)
	}
	if got := strings.Join(d.Reads, "、"); got != "package.json、package-lock.json、src/、public/、README.md" {
		t.Fatalf("reads = %s", got)
	}

	p, err := a.DraftDoc(context.Background(), "demo")
	if err != nil {
		t.Fatal(err)
	}
	if p.Path != ".cadora/direction.md" || p.Source != "pm" || p.State != "open" || p.Reason != pm.DraftReason {
		t.Fatalf("proposal = %+v", p)
	}
	for _, want := range []string{"# Demo 项目说明", "## 技术栈", "npm", "`src/`", "npm ci", "`npm run dev`"} {
		if !strings.Contains(p.Content, want) {
			t.Fatalf("draft lacks %q:\n%s", want, p.Content)
		}
	}
	items, _ := st.Inbox()
	found := false
	for _, it := range items {
		found = found || (it.Kind == "knowledge" && it.ProposalID == p.ID && strings.Contains(it.Title, "提议新方向"))
	}
	if !found {
		t.Fatalf("the draft should wait in the inbox: %+v", items)
	}
	// Not approved: nothing goes to the repository (no write task), and the check still says it is missing.
	if tasks, _ := st.Tasks("demo"); len(tasks) != 0 {
		t.Fatalf("a draft started work before approval: %+v", tasks)
	}
	if d, _ := st.DocsCheck("demo"); d.State != "missing" || d.Proposal == nil || d.Proposal.ID != p.ID || d.Proposal.State != "open" {
		t.Fatalf("docs check after drafting = %+v", d)
	}
	if b, _ := st.Bot("demo-pm"); b.Status != "idle" {
		t.Fatalf("PM should be idle after drafting: %+v", b)
	}

	// Rejected: the check shows it, and PM can draft again.
	if _, err := st.ReviewProposal(p.ID, false); err != nil {
		t.Fatal(err)
	}
	if d, _ := st.DocsCheck("demo"); d.Proposal == nil || d.Proposal.State != "rejected" {
		t.Fatalf("docs check after rejecting = %+v", d)
	}
	p2, err := a.DraftDoc(context.Background(), "demo")
	if err != nil || p2.ID == p.ID {
		t.Fatalf("second draft: %+v %v", p2, err)
	}
}

func TestDraftDocRefusesAndFails(t *testing.T) {
	st, a := setup(t, provider.Mock{})
	var se *store.Error
	if _, err := a.DraftDoc(context.Background(), "demo"); !errors.As(err, &se) || se.Status != 409 {
		t.Fatalf("draft before any check: %v", err)
	}
	checked(t, st, &store.RepoFacts{ClaudeMD: true, Tree: []string{"CLAUDE.md"}})
	if d, _ := st.DocsCheck("demo"); d.State != "ok" || !d.ClaudeMD {
		t.Fatalf("docs check = %+v", d)
	}
	if _, err := a.DraftDoc(context.Background(), "demo"); !errors.As(err, &se) || se.Code != "EXISTS" {
		t.Fatalf("draft with CLAUDE.md present: %v", err)
	}

	st2, a2 := setup(t, failing{})
	checked(t, st2, npmRepo)
	_, err := a2.DraftDoc(context.Background(), "demo")
	if !errors.As(err, &se) || !strings.Contains(se.Message, "PM 没起草出来：模型请求超时") {
		t.Fatalf("model failure: %v", err)
	}
	if props, _ := st2.Proposals(""); len(props) != 0 {
		t.Fatalf("a failed draft left a proposal: %+v", props)
	}
}
