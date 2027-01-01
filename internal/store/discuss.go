package store

import (
	"database/sql"
	"encoding/json"
	"fmt"
	"strings"
	"unicode/utf8"
)

// Discussions (2026-12-30: he had to leave cadora and talk to a strong model elsewhere to find out why the
// same trouble kept coming back). PM hands out work and has no way to read code; an investigation answers one
// question and turns what it finds into tasks. A discussion is an investigation the plan bot answers on its
// strongest rung: read-only over the code and its history, with the project's runs and chat in the brief, as
// many turns as he likes, and nothing comes of it (no task, no card) until he says so.
//
// The task's brief is the transcript, so a turn whose engine session is gone still knows what was said.

const flagDiscuss = "discuss"

const (
	maxTranscript   = 24000 // characters of the transcript a turn carries, the newest kept
	discussTasks    = 40
	discussMessages = 30
)

// DiscussionOf is the discussion a message belongs to: an answer card he quotes ("" for any other message).
func (s *Store) DiscussionOf(messageID string) string {
	var id string
	s.db.QueryRow(`SELECT t.id FROM messages m JOIN tasks t ON t.id=json_extract(m.body,'$.taskId')
		WHERE m.id=? AND m.kind='investigation' AND EXISTS(SELECT 1 FROM json_each(t.flags) WHERE value=?)`, messageID, flagDiscuss).Scan(&id)
	return id
}

func appendTranscript(tx *sql.Tx, taskID, heading, text string) error {
	_, err := tx.Exec("UPDATE tasks SET brief=brief||? WHERE id=?", "\n\n## "+heading+"\n"+strings.TrimSpace(text), taskID)
	return err
}

func tailRunes(s string, n int) string {
	if utf8.RuneCountInString(s) <= n {
		return s
	}
	r := []rune(s)
	return "（更早的内容略）\n" + string(r[len(r)-n:])
}

const discussRules = `
## 怎么讨论
- 你在和他讨论，不是在接任务。他要的是把事情想清楚：为什么会这样、哪里的设计有问题、该怎么取舍。
- 先查再说。代码、git 历史（git log、git show）、.cadora/ 下的规则和决策都可以看；下面附了最近的任务和对话。结论要能指到依据：文件和行号、提交、任务编号。没查到的就说没查到。
- 直接回答他问的，先给结论和你的建议，再说依据。不同意他的看法就说出来，并说明为什么；他反驳了就重新查，不要顺着说。
- 可以质疑现有的流程、规则和 cadora 自己的机制。同一个问题反复出现时，找它为什么没被根治，不要只建议再加一条规则。
- 他没有要求动手之前，不要给任务清单。要他定的事最多问一两个，写在最后。
- 用他说话的语言，像同事聊天，不堆术语。结论部分控制在他一两分钟能看完。
- 只读：不要改仓库里的文件，不要提交，不要启动、重启或修改任何服务。密码、令牌不要写进回答。

## 交付
写 ` + OutPlaceholder + `/report.json（UTF-8，严格 JSON）：
{"conclusion": "给他的完整回答（Markdown）", "evidence_level": "code", "evidence": [{"task_id": "T-123", "note": "这条说明了什么"}]}
` + evidenceShape

func renderDiscussBrief(tx *sql.Tx, taskID, projectID, title, transcript string) string {
	return fmt.Sprintf("# %s %s\n\n你是方案 bot，在和项目的负责人讨论。当前目录是目标分支的只读副本。\n\n%s\n%s%s",
		taskID, title, tailRunes(transcript, maxTranscript), discussRules, discussMaterial(tx, projectID))
}

func discussResumePrompt(said string) string {
	return "他接着说：\n" + strings.TrimSpace(strings.TrimPrefix(said, followUpHeading)) +
		"\n\n继续讨论。需要就再查，他反驳的地方重新核实。把这次的回答写进 " + OutPlaceholder + "/report.json（格式和之前一样，只写这次的回答）。" + evidenceShape
}

// discussMaterial is what the code cannot show: how recent tasks went, and what was said about them.
func discussMaterial(tx *sql.Tx, projectID string) string {
	var b strings.Builder
	b.WriteString("\n## 最近的任务（新的在前）\n")
	rows, err := tx.Query(`SELECT id, kind, title, state, rework_count, parked_reason, last_report FROM tasks
		WHERE project_id=? ORDER BY updated DESC LIMIT ?`, projectID, discussTasks)
	if err == nil {
		for rows.Next() {
			var id, kind, title, state, parked, report string
			var reworks int
			if rows.Scan(&id, &kind, &title, &state, &reworks, &parked, &report) != nil {
				continue
			}
			fmt.Fprintf(&b, "- %s [%s/%s] %s", id, kind, state, title)
			if reworks > 0 {
				fmt.Fprintf(&b, "，打回 %d 次", reworks)
			}
			if why := firstNonEmpty(strings.TrimSpace(parked), strings.TrimSpace(report)); why != "" {
				b.WriteString("：" + truncate(strings.Join(strings.Fields(why), " "), 200))
			}
			b.WriteString("\n")
		}
		rows.Close()
	}
	var said []string
	rows, err = tx.Query("SELECT author, body FROM messages WHERE conversation_id=? AND kind='text' ORDER BY seq DESC LIMIT ?", "pm:"+projectID, discussMessages)
	if err == nil {
		for rows.Next() {
			var author, raw string
			if rows.Scan(&author, &raw) != nil {
				continue
			}
			var body struct{ Text string }
			json.Unmarshal([]byte(raw), &body)
			if text := strings.Join(strings.Fields(body.Text), " "); text != "" {
				who := "PM"
				if author == "user" {
					who = "他"
				}
				said = append(said, "- "+who+"："+truncate(text, 300))
			}
		}
		rows.Close()
	}
	if len(said) > 0 {
		b.WriteString("\n## 最近他和 PM 的对话（旧的在前）\n")
		for i := len(said) - 1; i >= 0; i-- {
			b.WriteString(said[i] + "\n")
		}
	}
	return b.String()
}
