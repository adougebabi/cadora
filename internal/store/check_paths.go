package store

import (
	"context"
	"database/sql"
	"path"
	"regexp"
	"slices"
	"strings"
)

// Match shell words, including adjacent quoted fragments, without running the command.
var checkWords = regexp.MustCompile(`(?:'[^']*'|"[^"]*"|\\[^\n]|[^\s'";&|<>()\\])+|&&|\|\||[;&|<>()\n]`)
var fileWord = regexp.MustCompile(`(^\.|\.[\pL][\pL\pN_-]*$)`)
var pathWord = regexp.MustCompile(`^[\pL\pN_./@*?\[\] +~-]+$`)

func checkRepositoryPaths(command string) []string {
	var paths []string
	var program string
	var isGrep, grepPattern bool
	var optionArg string
	var inputRedirect bool
	for _, raw := range checkWords.FindAllString(command, -1) {
		switch raw {
		case "&&", "||", ";", "|", "&", "(", ")", "\n":
			program, optionArg, inputRedirect = "", "", false
			continue
		case "<":
			inputRedirect = true
			continue
		case ">":
			optionArg = "skip" // output can be created by the check
			continue
		}
		word := strings.Trim(raw, "\"'")
		word = strings.ReplaceAll(word, "\\ ", " ")
		if program == "" {
			if strings.Contains(word, "=") || word == "!" {
				continue
			}
			program = path.Base(word)
			isGrep = program == "grep" || program == "rg" || program == "egrep" || program == "fgrep"
			grepPattern = isGrep
			if !strings.Contains(word, "/") {
				continue
			}
		} else if optionArg != "" {
			arg := optionArg
			optionArg = ""
			if arg == "skip" {
				continue
			}
			inputRedirect = true
		} else if strings.HasPrefix(word, "-") && !inputRedirect {
			option, value, hasValue := strings.Cut(word, "=")
			switch {
			case isGrep && (option == "-e" || option == "--regexp"):
				grepPattern, optionArg = false, "skip"
			case isGrep && (option == "-f" || option == "--file"):
				grepPattern, optionArg = false, "path"
			case isGrep && slices.Contains([]string{"-g", "--glob", "--include", "--exclude", "--exclude-dir", "-m", "--max-count", "-A", "-B", "-C"}, option):
				optionArg = "skip"
			case isGrep && !strings.HasPrefix(option, "--"):
				// The pattern may follow or be attached to a short option bundle like -qe.
				if i := strings.IndexAny(option, "ef"); i > 0 {
					grepPattern = false
					optionArg = "skip"
					if option[i] == 'f' {
						optionArg = "path"
					}
					if i+1 < len(option) {
						value, hasValue = option[i+1:], true
					}
				}
			case (program == "test" || program == "[") && slices.Contains([]string{"-e", "-f", "-d", "-r", "-w", "-x", "-s", "-L"}, option):
				optionArg = "path"
			case slices.Contains([]string{"--prefix", "--config", "--project", "--manifest-path", "--file", "-C"}, option):
				optionArg = "path"
			case option == "-run" || (program == "find" && (option == "-name" || option == "-iname")):
				optionArg = "skip"
			}
			if hasValue {
				if optionArg == "path" {
					paths = appendRepoPath(paths, strings.Trim(value, "\"'"), true)
				}
				optionArg = ""
			}
			continue
		} else if grepPattern && !inputRedirect {
			grepPattern = false
			continue
		}
		if !inputRedirect && slices.Contains([]string{"echo", "printf", "test", "["}, program) {
			continue
		}
		fileOperand := inputRedirect || isGrep || slices.Contains([]string{"cat", "cd", "source", ".", "ls", "find"}, program)
		if program == "go" && strings.HasSuffix(word, "/...") {
			word = strings.TrimSuffix(word, "...")
		}
		paths = appendRepoPath(paths, word, fileOperand)
		inputRedirect = false
	}
	return paths
}

func appendRepoPath(paths []string, word string, fileOperand bool) []string {
	if word == "." || word == "-" || word == "]" || strings.HasPrefix(word, "/") || strings.HasPrefix(word, "~") ||
		!pathWord.MatchString(word) || (!fileOperand && !strings.Contains(word, "/") && !fileWord.MatchString(word)) {
		return paths
	}
	return append(paths, word)
}

func repositoryPathExists(paths []string, name string) bool {
	rel := path.Clean(name)
	if rel == "." {
		return true
	}
	if rel == ".." || strings.HasPrefix(rel, "../") {
		return false
	}
	// Check every directory prefix as well as tracked files. Git inventories do not list directories.
	if _, ok := slices.BinarySearch(paths, rel); ok && !strings.HasSuffix(name, "/") {
		return true
	}
	if strings.ContainsAny(rel, "*?[") {
		for _, p := range paths {
			for ; p != "."; p = path.Dir(p) {
				if ok, _ := path.Match(rel, p); ok {
					return true
				}
			}
		}
		return false
	}
	i, _ := slices.BinarySearch(paths, rel+"/")
	return i < len(paths) && strings.HasPrefix(paths[i], rel+"/")
}

// CheckCommandPaths lists the repository paths a check command reads, without running it.
func CheckCommandPaths(command string) []string { return checkRepositoryPaths(command) }

// RepositoryPathExists tells whether name (relative to the repository root) is a tracked file or a directory
// holding one. paths must be sorted.
func RepositoryPathExists(paths []string, name string) bool { return repositoryPathExists(paths, name) }

// TargetPaths is the complete tracked-file inventory of a project's target branch, as a space reported it.
type TargetPaths struct {
	Branch     string
	Head       string
	Space      string
	At         int64
	Paths      []string // sorted
	HasService bool     // the target recipe defines a service with a start command
}

// TargetRepositoryPaths returns the newest complete, current inventory of the project's target branch, or nil
// when no space has reported one for the branch's latest known head.
func (s *Store) TargetRepositoryPaths(projectID string) (*TargetPaths, error) {
	p, err := s.Project(projectID)
	if err != nil {
		return nil, err
	}
	var rawHeads string
	if err := s.db.QueryRow("SELECT target_heads FROM projects WHERE id=?", p.ID).Scan(&rawHeads); err != nil {
		return nil, err
	}
	var heads []string
	decodeJSON(rawHeads, &heads)
	var best *TargetPaths
	for _, spaceID := range projectSpaces(s.db, p.ID, p.Settings) {
		var raw string
		var at int64
		err := s.db.QueryRow("SELECT facts, at FROM project_checks WHERE project_id=? AND space_id=? AND stale=0", p.ID, spaceID).Scan(&raw, &at)
		if err == sql.ErrNoRows {
			continue
		}
		if err != nil {
			return nil, err
		}
		var facts RepoFacts
		decodeJSON(raw, &facts)
		if len(heads) > 0 && facts.TargetHead != heads[0] {
			continue
		}
		if facts.Target != p.TargetBranch || facts.Error != "" || facts.RepositoryPaths == nil || (best != nil && at <= best.At) {
			continue
		}
		name := spaceID
		s.db.QueryRow("SELECT name FROM spaces WHERE id=?", spaceID).Scan(&name)
		slices.Sort(facts.RepositoryPaths)
		best = &TargetPaths{Branch: facts.Target, Head: facts.TargetHead, Space: name, At: at, Paths: facts.RepositoryPaths, HasService: facts.PreviewService}
	}
	return best, nil
}

// VerificationToolReport is the tool availability observed on one space that can run verification.
type VerificationToolReport struct {
	Space       string
	At          int64
	Executables []string
	Items       []CheckItem // older spaces only report individual environment checks
}

// VerificationToolReports returns fresh reports only when every eligible space has checked in.
func (s *Store) VerificationToolReports(ctx context.Context, projectID string) ([]VerificationToolReport, error) {
	p, err := s.Project(projectID)
	if err != nil {
		return nil, err
	}
	ids := p.Settings.VerifySpaces
	if len(ids) == 0 {
		ids = projectSpaces(s.db, p.ID, p.Settings)
	}
	cutoff := s.now() - CheckRefresh.Milliseconds()
	var reports []VerificationToolReport
	for _, id := range ids {
		var report VerificationToolReport
		var executables, items string
		err := s.db.QueryRowContext(ctx, `SELECT spaces.name, c.at,
			COALESCE(CASE WHEN json_valid(c.facts) THEN json_extract(c.facts, '$.checkExecutables') END, 'null'),
			c.result
			FROM project_checks c JOIN spaces ON spaces.id=c.space_id
			WHERE c.project_id=? AND c.space_id=? AND c.stale=0 AND c.at>?`,
			p.ID, id, cutoff).Scan(&report.Space, &report.At, &executables, &items)
		if err == sql.ErrNoRows {
			return nil, nil
		}
		if err != nil {
			return nil, err
		}
		decodeJSON(executables, &report.Executables)
		decodeJSON(items, &report.Items)
		reports = append(reports, report)
	}
	return reports, nil
}
