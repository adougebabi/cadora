package knowledge

import (
	"embed"
	"io/fs"
	"path"
	"regexp"
	"slices"
	"sort"
	"strings"
)

// Stack packs. Lessons cadora learned about a kind of stack (a web frontend, SQL migrations) ship inside
// cadora as rules, so a project connected later starts with them instead of hitting the same problems
// again. A pack is switched on when the project's files show the stack (DetectPacks), or by the project's
// settings; its rules are added to the project's own at load time (Base.WithPacks), scoped to where the
// stack lives in that repository. Nothing is copied into the project: when cadora learns more, every
// project gets it.
//
// The project stays in charge. A rule in its .cadora/rules/ with the same file name as a pack rule
// replaces it (a project-specific version, or status: retired to switch it off), and a pack can be turned
// off as a whole in the project settings.

//go:embed packs
var packFS embed.FS

// PackUse is a pack switched on for a project and where its rules apply (the paths they are scoped to;
// empty: everywhere).
type PackUse struct {
	Name  string   `json:"name"`
	Paths []string `json:"paths,omitempty"`
}

// packDef says what a pack is about and how to tell a repository uses its stack.
type packDef struct {
	Name, Title string
	detect      func(paths []string) []string // the scope it found, nil when the stack is not there
}

var packs = []packDef{
	{"web-ui", "Web 前端：布局、响应式、设计 token、组件与文案", detectWebUI},
	{"sql-migrations", "SQL 数据库迁移", detectSQLMigrations},
}

// PackNames lists the packs cadora ships, with what each is about.
func PackNames() map[string]string {
	out := map[string]string{}
	for _, p := range packs {
		out[p.Name] = p.Title
	}
	return out
}

var uiFile = regexp.MustCompile(`\.(tsx|jsx|vue|svelte)$`)

// detectWebUI: component files (.tsx, .jsx, .vue, .svelte). The scope is the top-level directories they
// live in ("web/", "src/"), so backend tasks do not carry frontend rules.
func detectWebUI(paths []string) []string {
	var scope []string
	for _, p := range paths {
		if !uiFile.MatchString(p) || isVendored(p) {
			continue
		}
		top, _, nested := strings.Cut(p, "/")
		if !nested {
			continue
		}
		if s := top + "/"; !slices.Contains(scope, s) {
			scope = append(scope, s)
		}
	}
	return scope
}

var numbered = regexp.MustCompile(`^(.*?)\d+.*\.sql$`)

// detectSQLMigrations: .sql files in a directory whose name says migrations, or numbered schema files
// (schema_v41.sql). The scope is a glob per place they live: "db/migrations/*", "internal/store/schema_v*.sql".
func detectSQLMigrations(paths []string) []string {
	var scope []string
	add := func(s string) {
		if !slices.Contains(scope, s) {
			scope = append(scope, s)
		}
	}
	for _, p := range paths {
		if !strings.HasSuffix(p, ".sql") || isVendored(p) {
			continue
		}
		dir, base := path.Dir(p), path.Base(p)
		switch m := numbered.FindStringSubmatch(base); {
		case strings.Contains(strings.ToLower(path.Base(dir)), "migrat"):
			add(dir + "/*")
		case m != nil && m[1] != "":
			add(path.Join(dir, m[1]+"*.sql"))
		}
	}
	return scope
}

func isVendored(p string) bool {
	for _, seg := range strings.Split(p, "/") {
		switch seg {
		case "node_modules", "vendor", "third_party", "dist", "build":
			return true
		}
	}
	return false
}

// DetectPacks returns the packs a repository's tracked files call for, each with its scope.
func DetectPacks(paths []string) []PackUse {
	var out []PackUse
	for _, p := range packs {
		if scope := p.detect(paths); len(scope) > 0 {
			sort.Strings(scope)
			out = append(out, PackUse{Name: p.Name, Paths: scope})
		}
	}
	return out
}

// ResolvePacks applies a project's settings to what was detected: on adds a pack the files did not show
// (scoped everywhere), off removes one. Unknown names are ignored.
func ResolvePacks(detected []PackUse, on, off []string) []PackUse {
	var out []PackUse
	for _, u := range detected {
		if !slices.Contains(off, u.Name) {
			out = append(out, u)
		}
	}
	for _, name := range on {
		known := slices.ContainsFunc(packs, func(p packDef) bool { return p.Name == name })
		if known && !slices.Contains(off, name) && !slices.ContainsFunc(out, func(u PackUse) bool { return u.Name == name }) {
			out = append(out, PackUse{Name: name})
		}
	}
	return out
}

// PackDocs returns the rules of the packs in use, scoped to where each pack applies. A pack rule's id is
// pack/<pack>/<name> and its path .cadora/packs/<pack>/<name>.md (not a file in the project).
func PackDocs(uses []PackUse) []Doc {
	var out []Doc
	for _, u := range uses {
		entries, err := fs.ReadDir(packFS, "packs/"+u.Name)
		if err != nil {
			continue
		}
		for _, e := range entries {
			if e.IsDir() || !strings.HasSuffix(e.Name(), ".md") {
				continue
			}
			raw, err := packFS.ReadFile("packs/" + u.Name + "/" + e.Name())
			if err != nil {
				continue
			}
			d, err := Parse(RulesDir+"/"+e.Name(), raw)
			if err != nil {
				continue
			}
			name := strings.TrimSuffix(e.Name(), ".md")
			d.Pack, d.ID, d.Path = u.Name, "pack/"+u.Name+"/"+name, Dir+"/packs/"+u.Name+"/"+e.Name()
			if len(d.Paths) == 0 {
				d.Paths = slices.Clone(u.Paths)
			}
			out = append(out, d)
		}
	}
	return out
}

// RuleName is a rule's file name without .md: what a project rule and a pack rule are matched by.
func (d Doc) RuleName() string { return strings.TrimSuffix(path.Base(d.Path), ".md") }

// WithPacks returns the base with the rules of the packs in use added, except those the project replaces
// with a rule of the same file name (in any status). The base itself is not changed.
func (b *Base) WithPacks(uses []PackUse) *Base {
	if b == nil {
		b = &Base{}
	}
	if len(uses) == 0 {
		return b
	}
	own := map[string]bool{}
	for _, d := range b.Docs {
		if d.Kind == KindCorrection && d.Pack == "" {
			own[d.RuleName()] = true
		}
	}
	out := *b
	out.Docs = slices.Clone(b.Docs)
	for _, d := range PackDocs(uses) {
		if !own[d.RuleName()] {
			out.Docs = append(out.Docs, d)
		}
	}
	sort.SliceStable(out.Docs, func(i, j int) bool { return out.Docs[i].Path < out.Docs[j].Path })
	return &out
}

// PackFiles returns the files a pack ships besides its rules (check scripts), by path inside the pack.
func PackFiles(pack string) map[string][]byte {
	out := map[string][]byte{}
	root := "packs/" + pack + "/checks"
	fs.WalkDir(packFS, root, func(p string, e fs.DirEntry, err error) error {
		if err != nil || e.IsDir() {
			return nil
		}
		if raw, err := packFS.ReadFile(p); err == nil {
			out["checks/"+strings.TrimPrefix(p, root+"/")] = raw
		}
		return nil
	})
	return out
}
