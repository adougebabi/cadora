package knowledge

import (
	"strings"
	"testing"
	"testing/fstest"
)

func TestDetectPacks(t *testing.T) {
	got := DetectPacks([]string{
		"web/src/App.tsx", "web/node_modules/x/y.tsx", "Main.vue", "admin/pages/a.vue",
		"internal/store/schema_v41.sql", "internal/store/schema.sql", "db/migrations/0001_init.sql", "docs/x.md",
	})
	want := map[string]string{"web-ui": "admin/,web/", "sql-migrations": "db/migrations/*,internal/store/schema_v*.sql"}
	if len(got) != len(want) {
		t.Fatalf("got %+v", got)
	}
	for _, u := range got {
		if strings.Join(u.Paths, ",") != want[u.Name] {
			t.Errorf("%s scope = %v, want %s", u.Name, u.Paths, want[u.Name])
		}
	}
	if len(DetectPacks([]string{"cmd/main.go", "README.md"})) != 0 {
		t.Error("a Go service with no UI or migrations needs no pack")
	}
}

// Every rule a pack ships must have the shape a project's own rules must have.
func TestPackRulesAreWellFormed(t *testing.T) {
	for name := range PackNames() {
		docs := PackDocs([]PackUse{{Name: name, Paths: []string{"x/"}}})
		if len(docs) == 0 {
			t.Errorf("pack %s has no rules", name)
		}
		for _, d := range docs {
			if p := RuleProblems(d); len(p) > 0 {
				t.Errorf("%s: %v", d.ID, p)
			}
			if !d.IsRule() || d.Pack != name || !strings.HasPrefix(d.ID, "pack/"+name+"/") || strings.Join(d.Paths, ",") != "x/" {
				t.Errorf("%s: %+v", d.ID, d.Meta)
			}
		}
	}
	if len(PackFiles("sql-migrations")) == 0 {
		t.Error("sql-migrations ships its check script")
	}
}

func TestWithPacksAndSettings(t *testing.T) {
	b, err := LoadFS(fstest.MapFS{
		".cadora/rules/web-token-contrast.md": {Data: []byte("---\nstatus: retired\n---\n# 不适用\n\n这个项目只有暗色。")},
		".cadora/rules/own.md":                {Data: []byte("# 自己的\n\n做法。")},
	})
	if err != nil {
		t.Fatal(err)
	}
	merged := b.WithPacks([]PackUse{{Name: "web-ui", Paths: []string{"web/"}}})
	ids := map[string]bool{}
	for _, d := range merged.Docs {
		ids[d.ID] = true
	}
	if !ids["pack/web-ui/web-layout-no-horizontal-overflow"] || !ids["rule/own"] || ids["pack/web-ui/web-token-contrast"] {
		t.Fatalf("merge: %v", ids)
	}
	if len(b.Docs) != 2 {
		t.Error("WithPacks changed the base it was given")
	}
	got := ResolvePacks([]PackUse{{Name: "web-ui"}, {Name: "sql-migrations"}}, []string{"sql-migrations", "nope"}, []string{"web-ui"})
	if len(got) != 1 || got[0].Name != "sql-migrations" {
		t.Errorf("resolve = %+v", got)
	}
	if got := ResolvePacks(nil, []string{"web-ui"}, nil); len(got) != 1 || len(got[0].Paths) != 0 {
		t.Errorf("switched on by settings, scoped everywhere: %+v", got)
	}
}
