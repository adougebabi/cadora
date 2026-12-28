package pm

import (
	"fmt"
	"strings"

	"gopkg.in/yaml.v3"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// recipeBrief tells PM what verification provides, so the checks it writes in create_tasks can run there:
// what is installed and started before the checks, where an HTTP check lands, and which project-wide
// checks run anyway. raw is the target branch's recipe as the last knowledge sync saw it ("" = none).
// It changes only when the recipe does, so it belongs to PM's stable prefix.
func recipeBrief(raw string) string {
	var b strings.Builder
	b.WriteString("## 验收环境（写任务的 checks 时照这个来）\n")
	var r struct {
		Setup    []string `yaml:"setup"`
		Services []struct {
			Name   string `yaml:"name"`
			Health string `yaml:"health"`
		} `yaml:"services"`
		Checks   []model.Check `yaml:"checks"`
		PreMerge []string      `yaml:"pre_merge"`
	}
	if strings.TrimSpace(raw) == "" || yaml.Unmarshal([]byte(raw), &r) != nil {
		if strings.TrimSpace(raw) != "" {
			b.WriteString("验收配方（" + flow.RecipePath + "）格式不对，验收会直接失败；他问起时提醒他修。\n")
		} else {
			b.WriteString("项目还没有验收配方（" + flow.RecipePath + "）：验收前不装依赖、不启动服务。用可独立运行的 run 命令，命令所需环境由命令自行准备。\n")
			b.WriteString(recipeBootstrapAdvice())
		}
		b.WriteString(checksAdvice)
		return b.String()
	}
	if len(r.Setup) > 0 {
		b.WriteString("验收前已执行（依赖已装好、可直接用）：" + strings.Join(r.Setup, "；") + "\n")
	} else {
		b.WriteString("验收前不执行准备步骤：run 命令要自己能跑起来。\n")
	}
	if len(r.Services) > 0 {
		var names []string
		for i, sv := range r.Services {
			name := sv.Name
			if name == "" {
				name = fmt.Sprintf("service-%d", i+1)
			}
			names = append(names, name)
		}
		fmt.Fprintf(&b, "检查前会启动服务：%s。HTTP 检查的 url 写服务上的路径（如 /api/health），打到 %s；run 命令里可用环境变量 BASE_URL（如 http://127.0.0.1:端口）和 PORT 访问它。\n", strings.Join(names, "、"), names[0])
		if len(names) > 1 {
			// Each service has its own port (the space's verify recipe): name the others explicitly.
			var others []string
			for _, n := range names[1:] {
				others = append(others, fmt.Sprintf("%s：url 写 http://127.0.0.1:{{port:%s}}/路径，run 里用 $BASE_URL_%s", n, n, envName(n)))
			}
			b.WriteString("其他服务各有自己的端口——" + strings.Join(others, "；") + "。\n")
		}
	} else {
		b.WriteString("配方里没有服务：HTTP 路径检查没有服务可访问。\n")
		b.WriteString(recipeBootstrapAdvice())
	}
	if len(r.Checks) > 0 {
		b.WriteString("每个任务都会跑的通用检查（不用在任务里重复写）：")
		var cs []string
		for i, c := range r.Checks {
			id := c.ID
			if id == "" {
				id = fmt.Sprintf("check-%d", i+1)
			}
			what := strings.TrimSpace(c.Run)
			if c.HTTP != nil && c.HTTP.URL != "" {
				what = "GET " + c.HTTP.URL
			}
			cs = append(cs, fmt.Sprintf("%s（%s）", id, truncate(what, 60)))
		}
		b.WriteString(strings.Join(cs, "、") + "\n")
	}
	b.WriteString(checksAdvice)
	return b.String()
}

func recipeBootstrapAdvice() string {
	return "需要补建配方或预览时，用 create_tasks 建普通开发任务（design=false）。在 creates 里逐个列出本任务会新建、检查会读取的文件；checks 使用静态配方检查（如 cadora recipe validate " + flow.RecipePath + "）和在执行空间可独立运行的命令。命令若要启动服务，应自行准备依赖、分配端口、检查健康并清理进程。验收仍用目标分支规则；任务分支的新配方是检查对象。配方合并后，在执行空间运行 cadora recipe preview-check --repo <仓库地址> --target <目标分支>，独立确认健康检查通过。\n"
}

// checksAdvice is the part of the verification brief that does not depend on the recipe.
const checksAdvice = "每条能用机器判断的验收标准都配一个 check：run 在仓库根目录执行、退出码 0 算通过（比如跑这次要加的测试 go test ./internal/xxx -run TestYyy，或 curl \"$BASE_URL/api/...\" | grep ...）；url + contains 请求服务并检查返回里有这些文字。看不出机器怎么判断的标准（界面观感、交互顺不顺）可以不配，验收 bot 会对照代码和页面逐条判断；没有检查、验收 bot 也判断不了的标准会标成「未验证」，不算通过。\n" +
	"写检查时：范围只覆盖标准点名的对象，范围外的合法写法要放过；断言判断语义而不是某种字面写法（接受等价写法，界面尺寸、溢出这类改成在页面上实测）；失败时打印命中的文件和行号或实际值，不要只留退出码；派出去前先在目标分支上跑一遍，确认它在做对的实现上能通过；需要任务新文件的检查声明 creates，交稿后实际执行。同一条检查连续失败两次，先怀疑检查本身：用 update_task_criteria 改检查并写明原检查为什么不对，不能靠删掉检查或放宽要求让任务通过。\n\n"

// envName is how the space names a service in environment variables: "api" → "API", "web-ui" → "WEB_UI".
func envName(name string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(name) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	return b.String()
}
