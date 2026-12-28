package cadoraissue

import (
	"regexp"
	"strings"
	"unicode"
)

type Finding struct{ Field, Kind, Text, Hint string }
type termRule struct{ text, kind string }

var urlRe = regexp.MustCompile(`(?i)\b(?:https?://|ftp://|www\.)[^\s<>]+`)
var emailRe = regexp.MustCompile(`(?i)\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b`)
var ipv4Re = regexp.MustCompile(`\b(?:\d{1,3}\.){3}\d{1,3}\b`)
var ipv6Re = regexp.MustCompile(`(?i)(?:[0-9a-f]{1,4}:){2,}[0-9a-f]{1,4}`)
var absPathRe = regexp.MustCompile(`(?:[A-Za-z]:\\[^\s]+|/(?:[^\s/]+/)+[^\s]*|~/[^\s]+)`)
var relPathRe = regexp.MustCompile(`(?:\.\.?/[^\s]+|[^\s/]+/[^\s/]+/[^\s]+)`)
var fileRe = regexp.MustCompile(`(?i)\b[\w.-]+\.(?:go|js|ts|json|yaml|yml|toml|sql|md|txt|html|css|png|jpg|pdf|zip)\b`)
var hexCandidateRe = regexp.MustCompile(`\b[0-9a-fA-F]{7,}\b`)
var idRe = regexp.MustCompile(`\b[TRD]-[A-Za-z0-9][A-Za-z0-9_-]*\b`)
var mentionRe = regexp.MustCompile(`@[\p{L}\p{N}_-]+`)
var fenceRe = regexp.MustCompile("(?s)```.*?```")
var keyRe = regexp.MustCompile(`(?i)\b(?:github_pat_[A-Za-z0-9_]+|gh[pousr]_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._-]{15,})\b`)

func allowed(s string) bool {
	s = strings.TrimSpace(strings.ToLower(s))
	if strings.HasPrefix(s, "api/v1/") {
		return true
	}
	if strings.HasPrefix(s, "/api/v1/") || s == "report.json" || s == "plan.json" || s == "verify.yaml" || s == "node.js" {
		return true
	}
	if regexp.MustCompile(`^v?\d+(?:\.\d+){1,3}(?:[-+][\w.]+)?$`).MatchString(s) {
		return true
	}
	return false
}
func Lint(r Report, terms []string) []Finding {
	vals := []struct{ n, v string }{{"标题", r.Title}, {"使用场景", r.Scene}, {"出现的问题", r.Symptom}, {"影响", r.Impact}, {"复现步骤", r.Steps}, {"期望结果", r.Expected}, {"初步原因", r.Cause}, {"现在的情况", r.Current}, {"希望怎样", r.Wanted}, {"为什么需要", r.Why}}
	var out []Finding
	seen := map[string]bool{}
	add := func(field, kind, text string) {
		k := field + "|" + kind + "|" + text
		if text == "" || seen[k] {
			return
		}
		seen[k] = true
		out = append(out, Finding{field, kind, text, "像是项目或空间的名称"})
	}
	for _, x := range vals {
		v := x.v
		low := strings.ToLower(v)
		for _, t := range terms {
			t = strings.TrimSpace(t)
			if t == "" || allowed(t) {
				continue
			}
			tl := strings.ToLower(t)
			if tl == "cadora" || tl == "main" || tl == "dev" || tl == "claude" || tl == "codex" || tl == "opencode" || tl == "antigravity" || tl == "api" {
				continue
			}
			n := utf8Len(t)
			if hasHan(t) {
				if n < 2 {
					continue
				}
			} else if n < 3 {
				continue
			}
			matched := false
			if hasHan(t) {
				matched = strings.Contains(low, tl)
			} else {
				matched = regexp.MustCompile(`(?i)(^|[^\pL\pN])` + regexp.QuoteMeta(t) + `([^\pL\pN]|$)`).MatchString(v)
			}
			if matched {
				add(x.n, "禁用词", t)
			}
		}
		for _, p := range []struct {
			re *regexp.Regexp
			k  string
		}{{urlRe, "网址"}, {emailRe, "邮箱"}, {ipv4Re, "IP地址"}, {ipv6Re, "IP地址"}, {absPathRe, "绝对路径"}, {relPathRe, "相对路径"}, {fileRe, "文件名"}, {idRe, "编号"}, {mentionRe, "提及账号"}, {fenceRe, "代码块"}, {keyRe, "密钥"}} {
			for _, m := range p.re.FindAllString(v, -1) {
				if !allowed(m) {
					add(x.n, p.k, m)
				}
			}
		}
		for _, m := range hexCandidateRe.FindAllString(v, -1) {
			if hasHexLetterDigit(m) {
				add(x.n, "提交哈希", m)
			}
		}
		lines := strings.Split(v, "\n")
		for i := 0; i+2 < len(lines); i++ {
			count := 0
			for j := i; j < len(lines) && j < i+5; j++ {
				if looksLog(lines[j]) {
					count++
				} else {
					break
				}
			}
			if count >= 3 {
				add(x.n, "日志", strings.Join(lines[i:i+count], "\n"))
				break
			}
		}
	}
	return out
}
func utf8Len(s string) int {
	n := 0
	for range s {
		n++
	}
	return n
}
func hasHan(s string) bool {
	for _, r := range s {
		if unicode.Is(unicode.Han, r) {
			return true
		}
	}
	return false
}
func looksLog(s string) bool {
	s = strings.TrimSpace(s)
	return regexp.MustCompile(`^(?:\[[^]]+\]|\d{4}-\d\d-\d\d|(?:INFO|WARN|ERROR|DEBUG)\b|at\s+\S+|[A-Za-z_]+:\s)`).MatchString(s)
}

func hasHexLetterDigit(s string) bool {
	hasL, hasD := false, false
	for _, r := range s {
		if r >= '0' && r <= '9' {
			hasD = true
		}
		if (r >= 'a' && r <= 'f') || (r >= 'A' && r <= 'F') {
			hasL = true
		}
	}
	return hasL && hasD
}
