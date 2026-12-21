package store_test

import (
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/store"
)

// A connected project with no rules of its own: the files a space reported show a web frontend, so the
// web-ui pack's rules reach its PM and its verify runs (checks included); the knowledge page lists only
// the project's own files; switching the pack off in the settings removes it.
func TestStackPacksReachAProjectWithoutRules(t *testing.T) {
	s, _, sp, _ := spaceSetup(t)
	s.AssignSpace("demo", sp)
	claude := "claude"
	if _, err := s.UpdateBot("demo-verify-1", store.BotPatch{Engine: &claude}); err != nil {
		t.Fatal(err)
	}
	p, _ := s.Project("demo")
	if err := s.SaveCheck(sp, "demo", nil, nil, &store.RepoFacts{Target: p.TargetBranch, RepositoryPaths: []string{"app/src/main.tsx", "server/main.go"}}); err != nil {
		t.Fatal(err)
	}
	k, err := s.Knowledge("demo")
	if err != nil {
		t.Fatal(err)
	}
	var pack []string
	for _, d := range k.Base.Docs {
		if d.Pack == "web-ui" && len(d.Paths) == 1 && d.Paths[0] == "app/" {
			pack = append(pack, d.ID)
		}
	}
	if len(pack) < 10 {
		t.Fatalf("web-ui pack rules, scoped to app/: %v", pack)
	}
	if v, _ := s.KnowledgeView("demo"); len(v.Docs) != 0 {
		t.Errorf("pack rules are not the project's files: %+v", v.Docs)
	}

	task, err := s.CreateTask("demo", store.NewTask{Title: "页面", Bot: "demo-dev-1", Areas: []string{"app/src/pages/home.tsx"},
		Criteria: []model.Criterion{{Text: "当打开首页时，应看到问候语"}}})
	if err != nil {
		t.Fatal(err)
	}
	ver := devToVerify(t, s, sp, task.ID)
	if len(ver.Packs) != 1 || ver.Packs[0].Name != "web-ui" || !strings.Contains(ver.Brief, "pack/web-ui/web-layout-no-horizontal-overflow") {
		t.Fatalf("verify run: packs=%+v\n%s", ver.Packs, ver.Brief)
	}

	if _, err := s.SaveSettings("demo", []byte(`{"packsOff":["web-ui"]}`)); err != nil {
		t.Fatal(err)
	}
	k, _ = s.Knowledge("demo")
	for _, d := range k.Base.Docs {
		if d.Pack != "" {
			t.Fatalf("switched off, still there: %s", d.ID)
		}
	}
}
