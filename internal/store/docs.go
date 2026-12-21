package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"unicode/utf8"

	"cadora/internal/flow"
	"cadora/internal/knowledge"
)

// RepoFacts is what a space saw on a project's target branch while checking it: whether the repository
// describes itself to coding engines (CLAUDE.md or the direction file), how a Node project installs its
// dependencies, and a few files PM reads when it drafts a project description.
type RepoFacts struct {
	Empty          bool   `json:"empty,omitempty"`          // the repository has no branches yet
	ClaudeMD       bool   `json:"claudeMd"`                 // CLAUDE.md (or .claude/CLAUDE.md)
	Direction      bool   `json:"direction"`                // .cadora/direction.md
	VerifyRecipe   bool   `json:"verifyRecipe,omitempty"`   // .cadora/recipes/verify.yaml exists
	PreviewService bool   `json:"previewService,omitempty"` // .cadora/recipes/verify.yaml defines a service with start
	Node           bool   `json:"node,omitempty"`           // package.json at the root
	PackageManager string `json:"packageManager,omitempty"` // npm, pnpm, yarn, bun
	Lockfile       string `json:"lockfile,omitempty"`       // the lockfile that told, if any
	Error          string `json:"error,omitempty"`          // why the repository could not be looked at
	// Tree lists top-level entries and the entries one level below (directories end with "/").
	Tree []string `json:"tree,omitempty"`
	// RepositoryPaths is the complete list of tracked paths at Target, separate from the display tree.
	// Nil indicates that the worker did not provide a complete inventory.
	RepositoryPaths []string `json:"repositoryPaths,omitempty"`
	Target          string   `json:"target,omitempty"`
	TargetHead      string   `json:"targetHead,omitempty"`
	// CheckExecutables lists executable names on the space's PATH after environment setup.
	// Nil means the space could not provide a complete inventory. An empty list is a complete report.
	CheckExecutables []string `json:"checkExecutables"`
	// Files holds the start of a few telling files (README, package.json, go.mod, …), by path.
	Files map[string]string `json:"files,omitempty"`
}

// Limits on what a space may send about a repository.
const (
	RepositoryPathsMaxBytes  = 3 << 20
	CheckExecutablesMaxBytes = 128 << 10
	factsTreeMax             = 300
	factsFilesMax            = 12
	factsFileMax             = 6000 // runes per file
)

func (f *RepoFacts) trim() {
	if raw, err := json.Marshal(f.CheckExecutables); err != nil || len(raw) > CheckExecutablesMaxBytes {
		f.CheckExecutables = nil
	}
	if len(f.Tree) > factsTreeMax {
		f.Tree = f.Tree[:factsTreeMax]
	}
	if len(f.Files) > factsFilesMax {
		keys := make([]string, 0, len(f.Files))
		for k := range f.Files {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys[factsFilesMax:] {
			delete(f.Files, k)
		}
	}
	for k, v := range f.Files {
		if utf8.RuneCountInString(v) > factsFileMax {
			f.Files[k] = string([]rune(v)[:factsFileMax]) + "\n…（后面省略）"
		}
	}
	if utf8.RuneCountInString(f.Error) > 500 {
		f.Error = string([]rune(f.Error)[:500]) + "…"
	}
	f.PackageManager = strings.ToLower(strings.TrimSpace(f.PackageManager))
}

// Missing reports that the repository has code but neither CLAUDE.md nor the direction file.
func (f *RepoFacts) Missing() bool {
	return f != nil && f.Error == "" && !f.Empty && !f.ClaudeMD && !f.Direction
}

// Reads names what PM looks at when it drafts a project description, most telling first.
func (f *RepoFacts) Reads() []string {
	out := []string{}
	if f == nil {
		return out
	}
	files := make([]string, 0, len(f.Files))
	for k := range f.Files {
		files = append(files, k)
	}
	sort.SliceStable(files, func(i, j int) bool { return readRank(files[i]) < readRank(files[j]) })
	for _, k := range files {
		if strings.HasPrefix(strings.ToLower(k), "readme") {
			continue // last, after the directories
		}
		out = append(out, k)
		if k == "package.json" && f.Lockfile != "" {
			out = append(out, f.Lockfile)
		}
	}
	dirs := 0
	for _, e := range f.Tree {
		if strings.HasSuffix(e, "/") && strings.Count(e, "/") == 1 && !strings.HasPrefix(e, ".") && dirs < 3 {
			out = append(out, e)
			dirs++
		}
	}
	for _, k := range files {
		if strings.HasPrefix(strings.ToLower(k), "readme") {
			out = append(out, k)
		}
	}
	if len(out) > 6 {
		out = out[:6]
	}
	return out
}

func readRank(p string) int {
	for i, k := range []string{"package.json", "go.mod", "pyproject.toml", "Cargo.toml", "Makefile"} {
		if p == k {
			return i
		}
	}
	return 10
}

// DocsCheck is the access check's verdict on the project's own description, for the setup page.
type DocsCheck struct {
	// State: none (no space checks this project), pending (being checked), ok, missing, empty (no code yet),
	// error (the repository could not be looked at).
	State          string   `json:"state"`
	Target         string   `json:"target"`
	SpaceName      string   `json:"spaceName,omitempty"`
	At             int64    `json:"at,omitempty"`
	ClaudeMD       bool     `json:"claudeMd"`
	Direction      bool     `json:"direction"`
	VerifyRecipe   bool     `json:"verifyRecipe"`
	PreviewService bool     `json:"previewService"`
	RecipePath     string   `json:"recipePath"`
	Node           bool     `json:"node"`
	PackageManager string   `json:"packageManager,omitempty"`
	Lockfile       string   `json:"lockfile,omitempty"`
	Detail         string   `json:"detail,omitempty"`
	Reads          []string `json:"reads"`
	// Proposal is PM's latest draft of the direction file (open, approved, rejected or applied).
	Proposal *Proposal `json:"proposal,omitempty"`
}

// latestFacts returns the newest facts any of the project's spaces sent, the space that sent them, and
// whether some space is still checking.
func (s *Store) latestFacts(projectID string) (*RepoFacts, string, int64, bool, error) {
	p, err := s.Project(projectID)
	if err != nil {
		return nil, "", 0, false, err
	}
	var best *RepoFacts
	var bestSpace string
	var bestAt int64
	pending := false
	for _, id := range projectSpaces(s.db, projectID, p.Settings) {
		var raw string
		var at int64
		stale := 1
		err := s.db.QueryRow("SELECT facts, at, stale FROM project_checks WHERE project_id=? AND space_id=?", projectID, id).Scan(&raw, &at, &stale)
		if errors.Is(err, sql.ErrNoRows) {
			pending = true
			continue
		}
		if err != nil {
			return nil, "", 0, false, err
		}
		if stale == 1 || at == 0 {
			pending = true
		}
		if raw == "" || at <= bestAt {
			continue
		}
		var f RepoFacts
		decodeJSON(raw, &f)
		best, bestAt, bestSpace = &f, at, id
		s.db.QueryRow("SELECT name FROM spaces WHERE id=?", id).Scan(&bestSpace)
	}
	return best, bestSpace, bestAt, pending, nil
}

// RepoFacts is the newest view of the project's repository from the access checks (nil when none yet).
func (s *Store) RepoFacts(projectID string) (*RepoFacts, error) {
	f, _, _, _, err := s.latestFacts(projectID)
	return f, err
}

// DocsCheck tells whether the repository describes itself to coding engines, and where PM's draft is.
func (s *Store) DocsCheck(projectID string) (*DocsCheck, error) {
	p, err := s.Project(projectID)
	if err != nil {
		return nil, err
	}
	f, space, at, pending, err := s.latestFacts(projectID)
	if err != nil {
		return nil, err
	}
	out := &DocsCheck{Target: p.TargetBranch, RecipePath: flow.RecipePath, Reads: []string{}}
	switch {
	case len(projectSpaces(s.db, projectID, p.Settings)) == 0:
		out.State = "none"
		return out, nil
	case pending:
		out.State = "pending"
	case f == nil:
		// Checked, but by a space too old to look at the repository's contents.
		out.State = "error"
		out.Detail = "空间的版本太旧，没有检查项目说明；升级空间后重新检查"
		return out, nil
	}
	if f == nil {
		return out, nil
	}
	out.SpaceName, out.At = space, at
	out.ClaudeMD, out.Direction, out.Node = f.ClaudeMD, f.Direction, f.Node
	out.VerifyRecipe, out.PreviewService = f.VerifyRecipe, f.PreviewService
	out.PackageManager, out.Lockfile = f.PackageManager, f.Lockfile
	out.Reads = f.Reads()
	if out.State == "pending" {
		return out, nil
	}
	switch {
	case f.Error != "":
		out.State, out.Detail = "error", f.Error
	case f.Empty:
		out.State = "empty"
	case f.Missing():
		out.State = "missing"
	default:
		out.State = "ok"
	}
	if out.State == "missing" {
		row := s.db.QueryRow("SELECT "+proposalCols+" FROM knowledge_proposals WHERE project_id=? AND path=? AND source='pm' ORDER BY created DESC, id DESC LIMIT 1", projectID, knowledge.DirectionFile)
		if pr, err := scanProposal(row); err == nil {
			out.Proposal = &pr
		} else if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
	}
	return out, nil
}
