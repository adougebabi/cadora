package cadoraissue

import (
	"fmt"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"
)

type Kind string

const (
	KindBug         Kind = "bug"
	KindImprovement Kind = "improvement"
)

// 常用别名，便于调用方按中文业务术语命名。
const (
	KindDefect       = KindBug
	KindOptimization = KindImprovement
)

type Area string

const (
	AreaChat      Area = "群聊与 PM"
	AreaTask      Area = "任务与派工"
	AreaDesign    Area = "设计与原型"
	AreaAccept    Area = "验收与合并"
	AreaSpace     Area = "空间与引擎"
	AreaKnowledge Area = "知识与自动化"
	AreaUI        Area = "界面"
	AreaDeploy    Area = "接入与部署"
	AreaOther     Area = "其他"
)

var areas = []Area{AreaChat, AreaTask, AreaDesign, AreaAccept, AreaSpace, AreaKnowledge, AreaUI, AreaDeploy, AreaOther}

type Report struct {
	Kind                                                                        Kind
	Area                                                                        Area
	Title, Scene, Symptom, Impact, Steps, Expected, Cause, Current, Wanted, Why string
}
type Env struct{ Version, SpaceVersion, Engine string }
type Rendered struct {
	Title, Body string
	Labels      []string
}

// Areas lists the modules an issue may be filed under.
func Areas() []Area { return slices.Clone(areas) }

func Validate(r Report) error {
	if r.Kind != KindBug && r.Kind != KindImprovement {
		return fmt.Errorf("类型不合法")
	}
	ok := false
	for _, a := range areas {
		if r.Area == a {
			ok = true
		}
	}
	if !ok {
		return fmt.Errorf("涉及模块不合法")
	}
	if n := utf8.RuneCountInString(r.Title); n < 1 || n > 60 {
		return fmt.Errorf("标题长度必须为 1 到 60 字")
	}
	fields := []struct{ name, val string }{{"使用场景", r.Scene}, {"出现的问题", r.Symptom}, {"复现步骤", r.Steps}, {"期望结果", r.Expected}, {"影响", r.Impact}, {"初步原因", r.Cause}, {"现在的情况", r.Current}, {"希望怎样", r.Wanted}, {"为什么需要", r.Why}}
	for _, f := range fields {
		if utf8.RuneCountInString(f.val) > 1500 {
			return fmt.Errorf("%s最多1500字", f.name)
		}
	}
	if r.Kind == KindBug {
		for _, f := range []struct{ name, val string }{{"使用场景", r.Scene}, {"出现的问题", r.Symptom}, {"复现步骤", r.Steps}, {"期望结果", r.Expected}} {
			if strings.TrimSpace(f.val) == "" {
				return fmt.Errorf("缺少%s", f.name)
			}
		}
		if strings.TrimSpace(r.Current) != "" || strings.TrimSpace(r.Wanted) != "" || strings.TrimSpace(r.Why) != "" {
			return fmt.Errorf("缺陷不能填写优化字段")
		}
	} else {
		for _, f := range []struct{ name, val string }{{"现在的情况", r.Current}, {"希望怎样", r.Wanted}, {"为什么需要", r.Why}} {
			if strings.TrimSpace(f.val) == "" {
				return fmt.Errorf("缺少%s", f.name)
			}
		}
		if strings.TrimSpace(r.Scene) != "" || strings.TrimSpace(r.Symptom) != "" || strings.TrimSpace(r.Impact) != "" || strings.TrimSpace(r.Steps) != "" || strings.TrimSpace(r.Expected) != "" || strings.TrimSpace(r.Cause) != "" {
			return fmt.Errorf("优化不能填写缺陷字段")
		}
	}
	return nil
}
func clean(s string) string {
	re := regexp.MustCompile(`<!--(?s:.*?)-->`)
	return re.ReplaceAllString(s, "")
}
func envVal(s string) string {
	if strings.TrimSpace(s) == "" {
		return "未知"
	}
	return s
}
func engine(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	if s == "" {
		return "未知"
	}
	switch s {
	case "claude", "codex", "opencode", "antigravity", "api":
		return s
	}
	return "其他"
}
func Render(r Report, e Env) (Rendered, error) {
	if err := Validate(r); err != nil {
		return Rendered{}, err
	}
	title := string(r.Kind)
	if r.Kind == KindBug {
		title = "[缺陷] " + r.Title
	} else {
		title = "[优化] " + r.Title
	}
	var b strings.Builder
	b.WriteString("涉及模块\n\n")
	b.WriteString(string(r.Area))
	b.WriteString("\n\n")
	if r.Kind == KindBug {
		for _, p := range []struct{ h, v string }{{"使用场景", r.Scene}, {"出现的问题", r.Symptom}, {"影响", r.Impact}, {"复现步骤", r.Steps}, {"期望结果", r.Expected}, {"初步原因", r.Cause}} {
			if strings.TrimSpace(p.v) != "" {
				b.WriteString(p.h + "\n\n" + clean(p.v) + "\n\n")
			}
		}
		b.WriteString("运行环境\n\nCadora 版本：" + envVal(e.Version) + "\n空间程序版本：" + envVal(e.SpaceVersion) + "\n引擎类型：" + engine(e.Engine) + "\n\n")
	} else {
		for _, p := range []struct{ h, v string }{{"现在的情况", r.Current}, {"希望怎样", r.Wanted}, {"为什么需要", r.Why}} {
			b.WriteString(p.h + "\n\n" + clean(p.v) + "\n\n")
		}
		b.WriteString("Cadora 版本：" + envVal(e.Version) + "\n空间程序版本：" + envVal(e.SpaceVersion) + "\n引擎类型：" + engine(e.Engine) + "\n\n")
	}
	return Rendered{Title: title, Body: strings.TrimSpace(b.String()), Labels: []string{map[Kind]string{KindBug: "bug", KindImprovement: "enhancement"}[r.Kind]}}, nil
}
func WithID(body, id string) string {
	re := regexp.MustCompile(`<!--(?s:.*?)-->`)
	body = re.ReplaceAllString(body, "")
	body = strings.TrimRight(body, " \t\r\n")
	return body + "\n\n反馈编号：" + id + "\n<!-- cadora-issue:" + id + " -->"
}
