package pm

import (
	"fmt"
	"slices"
	"strconv"
	"strings"

	"cadora/internal/knowledge"
)

// ruleInput is what propose_knowledge carries for a rule besides the markdown body.
type ruleInput struct {
	Roles    []string `json:"roles"`
	Paths    []string `json:"paths"`
	Domain   string   `json:"domain"`
	Assert   string   `json:"assert"`
	Check    string   `json:"check"`
	Judgment string   `json:"judgment"`
	Status   string   `json:"status"`  // "retired" to retire the rule at path
	Nearest  []string `json:"nearest"` // the existing rules looked at before writing a new one
	TaskID   string   `json:"task_id"`
}

// ruleFile turns a proposed rule into the file to commit, or says what is wrong with it. Other knowledge
// passes through unchanged.
//
// A rule is one objective assertion filed under a domain, with the check that verifies it or why only
// judgment can (knowledge.RuleProblems). Before a new rule is written, the rules already in its domain
// have to be looked at: when the problem is one of them, that rule is changed and the task is added to its
// origin, instead of a second rule for the same thing. Changing an existing rule keeps what the proposal
// does not restate (roles, paths, domain, assertion, check, origin).
func ruleFile(path, content string, in ruleInput, base *knowledge.Base) (string, error) {
	rel := strings.TrimPrefix(strings.TrimPrefix(path, knowledge.Dir+"/"), "/")
	if !strings.HasPrefix(rel, "rules/") {
		return content, nil
	}
	full := knowledge.RulesDir + "/" + strings.TrimSuffix(strings.TrimPrefix(rel, "rules/"), ".md") + ".md"
	var prev *knowledge.Doc
	if base != nil {
		for i, d := range base.Docs {
			if d.Path == full {
				prev = &base.Docs[i]
			}
		}
		// Writing a rule with a stack pack rule's name overrides it for this project: start from the pack's.
		for i, d := range base.Docs {
			if prev == nil && d.Pack != "" && knowledge.RulesDir+"/"+d.RuleName()+".md" == full {
				p := base.Docs[i]
				p.Paths = nil // the pack's scope came from detection; the project states its own
				prev = &p
			}
		}
	}
	m := knowledge.Meta{}
	if prev != nil {
		m = prev.Meta
	}
	body := strings.TrimSpace(content)
	if strings.HasPrefix(body, "---") {
		// A whole file states its front matter itself; the parameters below can still add to it.
		d, err := knowledge.Parse(full, []byte(body+"\n"))
		if err != nil {
			return "", err
		}
		m, body = d.Meta, d.Body
		if in.Status == "" {
			in.Status = d.Status
		}
	}
	m.Roles = firstSet(in.Roles, m.Roles)
	m.Paths = firstSet(in.Paths, m.Paths)
	m.Domain = orString(strings.TrimSpace(in.Domain), m.Domain)
	m.Assert = orString(strings.Join(strings.Fields(in.Assert), " "), m.Assert)
	if strings.TrimSpace(in.Check) != "" && strings.TrimSpace(in.Judgment) != "" {
		return "", fmt.Errorf("check 和 judgment 只写一个：有检查就不需要人工判断")
	}
	if c := strings.TrimSpace(in.Check); c != "" {
		m.Check, m.Judgment = c, ""
	}
	if j := strings.TrimSpace(in.Judgment); j != "" {
		m.Judgment, m.Check = j, ""
	}
	if t := strings.ToUpper(strings.TrimSpace(in.TaskID)); t != "" && !slices.Contains(m.Origin, t) {
		m.Origin = append(slices.Clone(m.Origin), t)
	}
	retiring := in.Status == knowledge.StatusRetired

	if len(m.Roles) == 0 {
		return "", fmt.Errorf("规则要写明给谁（roles）：pm、plan、design、dev、verify 里选真正要照着做的角色")
	}
	if !retiring {
		d := knowledge.Doc{Meta: m, Body: body}
		if problems := knowledge.RuleProblems(d); len(problems) > 0 {
			return "", fmt.Errorf("这条规则还不能提：\n- %s", strings.Join(problems, "\n- "))
		}
		if prev == nil && len(in.Nearest) == 0 && base != nil {
			if same := base.RulesIn(m.Domain); len(same) > 0 {
				lines := make([]string, len(same))
				for i, r := range same {
					lines[i] = r.Line() + "（path: " + strings.TrimPrefix(r.Path, knowledge.Dir+"/") + "）"
				}
				return "", fmt.Errorf("%s 下已有这些规则。先看这次的问题是不是其中一条没守住：是的话改那一条（path 用它的路径，task_id 写这次的任务，它会记进 origin；它没有检查就顺便把检查补上），不要再写一条。确认都不是，再在 nearest 里写上你看过的规则编号重新提。\n%s",
					m.Domain, strings.Join(lines, "\n"))
			}
		}
	}

	var b strings.Builder
	b.WriteString("---\n")
	if retiring {
		b.WriteString("status: retired\n")
	}
	if m.Domain != "" {
		b.WriteString("domain: " + m.Domain + "\n")
	}
	b.WriteString("roles: [" + strings.Join(m.Roles, ", ") + "]\n")
	if len(m.Paths) > 0 {
		b.WriteString("paths: " + quotedList(m.Paths) + "\n")
	}
	if m.Assert != "" {
		b.WriteString("assert: " + strconv.Quote(m.Assert) + "\n")
	}
	if m.Check != "" {
		b.WriteString("check: " + strconv.Quote(m.Check) + "\n")
	}
	if m.Judgment != "" {
		b.WriteString("judgment: " + strconv.Quote(m.Judgment) + "\n")
	}
	if m.EnforcedBy != "" {
		b.WriteString("enforced_by: " + strconv.Quote(m.EnforcedBy) + "\n")
	}
	if len(m.Origin) > 0 {
		b.WriteString("origin: [" + strings.Join(m.Origin, ", ") + "]\n")
	}
	b.WriteString("---\n")
	return b.String() + body + "\n", nil
}

func quotedList(xs []string) string {
	q := make([]string, len(xs))
	for i, x := range xs {
		q[i] = strconv.Quote(x)
	}
	return "[" + strings.Join(q, ", ") + "]"
}

func firstSet(a, b []string) []string {
	if len(a) > 0 {
		return a
	}
	return b
}

func orString(a, b string) string {
	if a != "" {
		return a
	}
	return b
}
