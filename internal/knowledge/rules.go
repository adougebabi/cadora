package knowledge

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
)

// A rule (.cadora/rules/*.md) is one objective assertion about the project, filed under a domain, and
// verified by a check or, only when no machine can tell, by stated judgment. Rules used to be written one
// incident at a time as prose; they piled up, repeated each other and stopped fitting in a brief. The shape
// below is what a new or changed rule must have; older files without it still load (a project connected
// before this keeps working), and the weekly checkup asks for them to be rewritten.

// CheckTodo marks a rule whose assertion is testable but whose check is not written yet.
const CheckTodo = "todo"

// Domains are the areas rules are filed under, with what each covers. A rule's domain is "<area>/<name>":
// these names first, a new name only when none fits, and the area always from domainAreas.
var Domains = []struct{ Name, About string }{
	{"web/layout", "布局、响应式、滚动、溢出、两端互不影响"},
	{"web/token", "颜色、间距、圆角、字号等取值来源"},
	{"web/component", "控件选型、组件用法、可访问性"},
	{"web/copy", "界面文案与语气"},
	{"web/data", "界面上的数据展示（未知、空、错误）"},
	{"api/contract", "接口的请求、返回和兼容"},
	{"db/migration", "数据库结构与迁移"},
	{"backend/structure", "后端代码的分层与共享文件的改法"},
	{"backend/error", "错误处理、失败分类、日志"},
	{"ops/release", "构建、发布、部署"},
	{"test/check", "测试与检查本身怎么写"},
}

var domainAreas = []string{"web", "mobile", "api", "db", "backend", "ops", "test", "docs"}

var domainPattern = regexp.MustCompile(`^([a-z]+)/[a-z0-9][a-z0-9-]*$`)

// fixedSize finds a size written as one exact pixel value ("= 48px", "为 240px", "固定 32px") in an assertion.
var fixedSize = regexp.MustCompile(`(=|＝|等于|为|是|固定(为)?)\s*\d+(\.\d+)?\s*px`)

// sizeBound is wording that makes a pixel value a bound rather than an exact value.
var sizeBound = regexp.MustCompile(`≥|≤|>=|<=|>|<|不小于|不大于|不少于|不超过|至少|最多|最少|以内|以上|以下|min|max`)

// IsRule reports whether d is a rule (a correction under rules/, or one from a stack pack).
func (d Doc) IsRule() bool {
	return d.Kind == KindCorrection && (d.Pack != "" || strings.HasPrefix(d.Path, RulesDir+"/"))
}

// Shaped reports whether a rule has the domain and assertion of the current shape.
func (d Doc) Shaped() bool { return d.Domain != "" && strings.TrimSpace(d.Assert) != "" }

// Line is a rule in one line for a brief's map: its id and its assertion (older rules: a summary).
func (d Doc) Line() string {
	text := strings.Join(strings.Fields(d.Assert), " ")
	if text == "" {
		text = d.Title + "：" + Describe(d, 80)
	}
	switch {
	case d.Check != "" && d.Check != CheckTodo:
		text += "（检查：" + d.Check + "）"
	case d.Judgment != "":
		text += "（人工判断）"
	}
	return "- " + d.ID + "：" + text
}

// RuleProblems lists what keeps d from being a well-formed rule, in words for whoever proposed it. Empty
// means it is fine. It checks the shape only; whether a nearby rule already covers it is the caller's
// question (it needs the other rules).
func RuleProblems(d Doc) []string {
	var out []string
	switch m := domainPattern.FindStringSubmatch(d.Domain); {
	case d.Domain == "":
		out = append(out, "缺 domain：从这些领域里选一个——"+DomainList())
	case m == nil || !slices.Contains(domainAreas, m[1]):
		out = append(out, fmt.Sprintf("domain %q 格式不对：写成「领域/名字」，领域是 %s 之一；优先用已有的：%s", d.Domain, strings.Join(domainAreas, "、"), DomainList()))
	}
	assert := strings.TrimSpace(d.Assert)
	if assert == "" {
		out = append(out, "缺 assert：用一句客观断言写这条规则，写明作用域和能测量的指标（例：「≤768px 视口下，所有可点击元素的命中区域 ≥ 44×44px」，不要写「按钮要足够大」）")
	} else if strings.HasPrefix(d.Domain, "web/") && fixedSize.MatchString(assert) && !sizeBound.MatchString(assert) {
		out = append(out, "assert 把尺寸写成了固定像素值：尺寸写成约束（≥、≤、不溢出、跨页面一致、随容器缩放），具体数值引用 design token")
	}
	check, judgment := strings.TrimSpace(d.Check), strings.TrimSpace(d.Judgment)
	switch {
	case check == "" && judgment == "":
		out = append(out, "check 和 judgment 必须写一个：能由机器验证就在 check 写检查脚本或测试的路径（还没写就填 todo，并建任务去写）；确实判断不了才在 judgment 写为什么、由谁怎么判")
	case check != "" && judgment != "":
		out = append(out, "check 和 judgment 只写一个：有检查就不需要人工判断")
	}
	if utf8Len(d.Body) > ruleBodyMax {
		out = append(out, fmt.Sprintf("正文 %d 字，超过 %d 字：只写怎么做和例外，背景放进 origin（任务编号）", utf8Len(d.Body), ruleBodyMax))
	}
	return out
}

// ruleBodyMax is how long a rule's body may be: rules travel in briefs, a long one crowds out the rest.
const ruleBodyMax = 600

func utf8Len(s string) int { return len([]rune(s)) }

// DomainList is the known domains in one line, for tool descriptions and error messages.
func DomainList() string {
	parts := make([]string, len(Domains))
	for i, d := range Domains {
		parts[i] = d.Name + "（" + d.About + "）"
	}
	return strings.Join(parts, "、")
}

// RulesIn returns the effective rules filed under domain, sorted by path.
func (b *Base) RulesIn(domain string) []Doc {
	var out []Doc
	for _, d := range b.Docs {
		if d.IsRule() && d.Effective() && d.Domain == domain {
			out = append(out, d)
		}
	}
	return out
}

// IsTaskDesignNote reports whether p is design/t-<n>.md: the note one design task left behind, not a
// project-wide spec. Briefs and the PM's list leave these out; they stay readable by path.
func IsTaskDesignNote(p string) bool {
	name, ok := strings.CutPrefix(p, DesignDir+"/t-")
	if !ok {
		return false
	}
	name = strings.TrimSuffix(name, ".md")
	return name != "" && strings.Trim(name, "0123456789") == ""
}
