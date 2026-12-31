package store

import (
	"database/sql"
	"fmt"
	"regexp"
	"strings"
	"time"
)

// Environment failures at run time (docs/cadora-direction.md, B3). A run that failed because the machine
// lacks something (a command, the browser, disk, an executable temp dir, a sane worktree) is not the task's
// fault: it does not count as a failure or a rework. The space is asked to check its environment again (that
// check installs what it can), and the same step is retried a few minutes later. If the check finds
// something it cannot fix, PM tells the person what is missing and how to fix it (envCheckNotice).

// EnvRetries is how many times one step is retried for the environment before it fails the normal way.
const EnvRetries = 2

// EnvRetryDelay is how long a step waits after an environment failure, so the recheck can finish first.
const EnvRetryDelay = 3 * time.Minute

var envFailureText = regexp.MustCompile(`(?i)(: not found\b|command not found|executable file not found|` +
	`Executable doesn't exist|playwright install|chromium[^\n]{0,24}(缺失|缺少|missing|not installed|not found)|(缺失|缺少|没有) ?chromium|` +
	`no space left on device|磁盘(已满|空间不足)|permission denied[^\n]{0,80}(/tmp|go-build)|(/tmp|go-build)[^\n]{0,120}permission denied|` +
	`ERR_PNPM_STORE_DIR|EROFS|read-only file system|准备工作区失败|not a git repository|cannot force update the branch)`)

// envFailureOf returns what in a finished run points at the environment, or "" when nothing does. A failed
// run counts when its summary does; a verification only when every failing check does (one real failure
// among them is the task's).
func envFailureOf(kind, outcome string, r RunResult) string {
	if kind == "verify" {
		var first string
		for _, c := range r.Checks {
			if c.Status != "fail" && c.Status != "error" {
				continue
			}
			text := c.Summary + "\n" + c.Output
			if !envFailureText.MatchString(text) {
				return ""
			}
			if first == "" {
				first = c.ID + "：" + truncate(strings.TrimSpace(c.Summary), 160)
			}
		}
		if first != "" || outcome != "failed" {
			return first
		}
	}
	if outcome == "failed" && envFailureText.MatchString(r.Summary) {
		return truncate(r.Summary, 200)
	}
	return ""
}

// retryEnv queues the same step again after EnvRetryDelay (not a failure, same bot) and asks the space to
// check its environment for the project again.
func (f *flowTx) retryEnv(id, runKind, bot, spaceID, detail string, count int) error {
	if bot != "" {
		if _, err := f.tx.Exec(`UPDATE bots SET status='idle', activity='', current_task_id=''
			WHERE id=? AND current_task_id=? AND NOT EXISTS (SELECT 1 FROM runs WHERE bot_id=? AND state='running')`, bot, f.t.ID, bot); err != nil {
			return err
		}
	}
	if _, err := f.tx.Exec("UPDATE project_checks SET stale=1, asked=0, requested=? WHERE project_id=? AND space_id=?", f.now, f.t.ProjectID, spaceID); err != nil {
		return err
	}
	var space string
	f.tx.QueryRow("SELECT name FROM spaces WHERE id=?", spaceID).Scan(&space)
	space = firstNonEmpty(space, spaceID)
	at := f.now + EnvRetryDelay.Milliseconds()
	when := atBeijing(at, "15:04")
	label := fmt.Sprintf("环境问题（不计失败、不换 bot），已让 %s 重新检测环境，%s 后自动重试", space, when)
	next, err := nextFreeID(f.tx, "run", "R-", "runs")
	if err != nil {
		return err
	}
	if _, err = f.tx.Exec(`UPDATE runs SET state='transient',summary=?,result=json_set(result,'$.retryAt',?,'$.outcome','transient','$.envFailure',?) WHERE id=?`,
		truncate(label+"："+detail, 300), at, detail, id); err != nil {
		return err
	}
	if _, err = f.tx.Exec(`INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,attempt,repair,summary,result)
		SELECT ?,task_id,kind,bot_id,'',engine,'queued',0,?,attempt,repair,?,json_object('transientCount',?,'retryAt',?,'envRetry',1) FROM runs WHERE id=?`,
		next, f.now, label, count+1, at, id); err != nil {
		return err
	}
	if _, err = f.tx.Exec("UPDATE tasks SET state=CASE WHEN state IN ('developing','investigating') THEN 'ready' ELSE state END,parked_reason='',updated=? WHERE id=?", f.now, f.t.ID); err != nil {
		return err
	}
	return f.say("pm", chatLine{TaskID: f.t.ID, Text: fmt.Sprintf("%s 遇到 %s 的环境小问题，正在重检，%s 后自动接着跑", f.t.ID, space, when), Detail: detail})
}

// Environment check items (the space's envItems) and how to fix them by hand.
var envCheckLabels = map[string]string{"go": "Go 工具链", "node": "Node.js", "pm": "包管理器", "browser": "截图浏览器", "host": "临时目录与磁盘"}

var envCheckFix = map[string]string{
	"go":      "按 https://go.dev/dl 安装 Go，并确认 cadora 空间进程的 PATH 里能找到 go",
	"node":    "安装 Node.js 20 以上（建议用 nvm），并确认 cadora 空间进程的 PATH 里能找到 node 和 npx",
	"pm":      "mkdir -p ~/.local/bin && corepack enable --install-directory ~/.local/bin pnpm yarn",
	"browser": "sudo npx -y playwright@1.58.0 install-deps chromium && npx -y playwright@1.58.0 install chromium",
	"host":    "临时目录不能执行程序时设置 GOTMPDIR；磁盘不够时清理空间或换数据目录",
}

// envCheckNotice tells the person in PM chat when a space's environment check for a project starts failing
// on something it could not fix by itself, and when it is fine again. Only changes are said.
func envCheckNotice(tx *sql.Tx, now int64, projectID, spaceID string, before, after []CheckItem) error {
	was := map[string]bool{}
	for _, it := range before {
		if envCheckLabels[it.Key] != "" && !it.OK {
			was[it.Key] = true
		}
	}
	var broken, fixed []string
	var detail strings.Builder
	still := map[string]bool{}
	for _, it := range after {
		if envCheckLabels[it.Key] == "" {
			continue
		}
		if !it.OK {
			still[it.Key] = true
			if !was[it.Key] {
				broken = append(broken, envCheckLabels[it.Key])
				fmt.Fprintf(&detail, "%s：%s\n修复：%s\n\n", envCheckLabels[it.Key], it.Detail, envCheckFix[it.Key])
			}
		}
	}
	for k := range was {
		if !still[k] {
			fixed = append(fixed, envCheckLabels[k])
		}
	}
	if len(broken) == 0 && len(fixed) == 0 {
		return nil
	}
	var space string
	tx.QueryRow("SELECT name FROM spaces WHERE id=?", spaceID).Scan(&space)
	space = firstNonEmpty(space, spaceID)
	if len(broken) > 0 {
		return mirrorPM(tx, now, projectID, chatLine{
			Text:   fmt.Sprintf("%s 的环境缺了%s，我自动装不了，需要你在那台机器上处理一下，修好后在接入页点「重新检测」，卡住的任务会自己接着跑。", space, strings.Join(broken, "、")),
			Detail: strings.TrimSpace(detail.String()),
		})
	}
	return mirrorPM(tx, now, projectID, chatLine{Text: fmt.Sprintf("%s 的%s好了，之前因为环境卡住的任务会自己接着跑。", space, strings.Join(fixed, "、"))})
}
