package store

import (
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
