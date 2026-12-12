package store

import (
	"database/sql"
	"fmt"
	"regexp"
	"strings"
	"unicode/utf8"

	"cadora/internal/model"
)

// Group chat is a conversation, not a log (rule chat-message-voice): every line there has a speaker —
// the bot that did the work, the project's PM, or the person — says one first-person sentence, keeps
// long content (failure reasons, logs, PR errors) in `detail`, and @mentions the bot it hands work to.
//
// Message bodies in a group carry, besides their own fields:
//
//	speaker  — {id, kind: bot|user, role, name, avatar}: who says it
//	mentions — [{id, name}]: the bots it @s
//	refs     — [{kind: task|commit|pr, id, url?}]: the task ids, commits and PRs it names
//	detail   — the long part, shown folded under the sentence
//
// They are worked out when the message is written. Messages written before carry none of them; reading
// derives them from the author and the text, so old history still reads the same way.

// queryer is a *sql.Tx or a *sql.DB.
type queryer interface {
	QueryRow(query string, args ...any) *sql.Row
}

// chatLine is one first-person sentence in a project group.
type chatLine struct {
	Text     string   // one sentence, said by the speaker
	Detail   string   // long content, folded under the sentence
	TaskID   string   // the task it is about
	Mentions []string // ids of the bots it @s (handoffs)
	Refs     []map[string]any
}

// MaxLineRunes is the longest reason kept inside the sentence; longer ones go to the detail.
const MaxLineRunes = 40

// short says whether s fits inside a sentence: one line, at most MaxLineRunes characters.
func short(s string) bool {
	s = strings.TrimSpace(s)
	return s != "" && !strings.Contains(s, "\n") && utf8.RuneCountInString(s) <= MaxLineRunes
}

// say posts a first-person line in the project's group as author ("bot:<id>", "pm" or "user").
func say(tx *sql.Tx, now int64, project, author string, l chatLine) error {
	_, err := insertMessage(tx, now, "group:"+project, author, "event", l.body(tx, project))
	return err
}

func (l chatLine) body(q queryer, project string) map[string]any {
	body := map[string]any{"text": strings.TrimSpace(l.Text)}
	if d := strings.TrimSpace(l.Detail); d != "" {
		body["detail"] = d
	}
	if l.TaskID != "" {
		body["taskId"] = l.TaskID
	}
	if len(l.Mentions) > 0 {
		body["mentions"] = mentionsOf(q, l.Mentions)
	}
	if len(l.Refs) > 0 {
		body["refs"] = l.Refs
	}
	return body
}

// botAuthor is the author of a bot's own line, or PM when the step has no bot.
func botAuthor(botID string) string {
	if botID == "" {
		return "pm"
	}
	return "bot:" + botID
}

// botName is a bot's display name ("" when unknown).
func botName(q queryer, botID string) string {
	var name string
	if botID != "" {
		q.QueryRow("SELECT name FROM bots WHERE id=?", botID).Scan(&name)
	}
	return name
}

// at is "@name" for a bot, or fallback when it has no bot.
func at(q queryer, botID, fallback string) string {
	if n := botName(q, botID); n != "" {
		return "@" + n
	}
	return fallback
}

func mentionsOf(q queryer, ids []string) []map[string]any {
	out := []map[string]any{}
	seen := map[string]bool{}
	for _, id := range ids {
		if id == "" || id == "pm" || id == "user" || seen[id] {
			continue
		}
		seen[id] = true
		out = append(out, map[string]any{"id": id, "name": firstNonEmpty(botName(q, id), id)})
	}
	return out
}

// speakers resolves authors to speakers, caching what it looked up.
type speakers struct {
	q    queryer
	seen map[string]map[string]any
}

func newSpeakers(q queryer) *speakers { return &speakers{q: q, seen: map[string]map[string]any{}} }

func (s *speakers) of(author, project string) map[string]any {
	key := author + "@" + project
	if sp, ok := s.seen[key]; ok {
		return sp
	}
	sp := s.resolve(author, project)
	s.seen[key] = sp
	return sp
}

func (s *speakers) resolve(author, project string) map[string]any {
	bot := func(where string, args ...any) map[string]any {
		var id, role, name, avatar string
		if s.q.QueryRow("SELECT id, role, name, avatar FROM bots WHERE "+where+" LIMIT 1", args...).Scan(&id, &role, &name, &avatar) != nil {
			return nil
		}
		var a model.Avatar
		decodeJSON(avatar, &a)
		return map[string]any{"id": id, "kind": "bot", "role": role, "name": name, "avatar": a}
	}
	switch {
	case author == "user":
		var name string
		s.q.QueryRow("SELECT name FROM users ORDER BY id LIMIT 1").Scan(&name)
		return map[string]any{"id": "user", "kind": "user", "name": firstNonEmpty(name, "你"), "avatar": nil}
	case strings.HasPrefix(author, "bot:"):
		if sp := bot("id=?", strings.TrimPrefix(author, "bot:")); sp != nil {
			return sp
		}
		id := strings.TrimPrefix(author, "bot:")
		return map[string]any{"id": id, "kind": "bot", "name": id, "avatar": nil}
	case author == "inbox":
		return map[string]any{"id": "inbox", "kind": "bot", "role": "inbox", "name": "收件箱", "avatar": nil}
	}
	// PM, and the system lines of older messages: the project's PM says them.
	if sp := bot("project_id=? AND role='pm' ORDER BY deleted, position", project); sp != nil {
		return sp
	}
	return map[string]any{"id": "pm", "kind": "bot", "role": "pm", "name": "PM", "avatar": nil}
}

var (
	taskRefRE   = regexp.MustCompile(`\bT-\d+\b`)
	prRefRE     = regexp.MustCompile(`https?://[^\s）)]+/pull/(\d+)`)
	prNumRE     = regexp.MustCompile(`\bPR\s*#(\d+)\b`)
	commitRefRE = regexp.MustCompile(`[（(]([0-9a-f]{7,40})[)）]`)
)

// refsOf lists the task ids, commits and PRs a message names, explicit ones first.
func refsOf(body map[string]any) []map[string]any {
	out := []map[string]any{}
	seen := map[string]bool{}
	add := func(r map[string]any) {
		k, _ := r["kind"].(string)
		id, _ := r["id"].(string)
		if k == "" || id == "" || seen[k+":"+id] {
			return
		}
		seen[k+":"+id] = true
		out = append(out, r)
	}
	switch rs := body["refs"].(type) {
	case []map[string]any:
		for _, r := range rs {
			add(r)
		}
	case []any:
		for _, r := range rs {
			if m, ok := r.(map[string]any); ok {
				add(m)
			}
		}
	}
	str := func(k string) string { v, _ := body[k].(string); return v }
	if id := str("taskId"); id != "" {
		add(map[string]any{"kind": "task", "id": id})
	}
	if c, ok := body["commit"].(map[string]any); ok {
		if sha, _ := c["sha"].(string); sha != "" {
			r := map[string]any{"kind": "commit", "id": shortSHA(sha), "sha": sha}
			if url, _ := c["url"].(string); url != "" {
				r["url"] = url
			}
			add(r)
		}
	}
	if items, ok := body["items"].([]any); ok {
		for _, it := range items {
			if m, ok := it.(map[string]any); ok {
				if id, _ := m["taskId"].(string); id != "" {
					add(map[string]any{"kind": "task", "id": id})
				}
			}
		}
	} else if items, ok := body["items"].(dispatchBatch); ok {
		for _, m := range items {
			if id, _ := m["taskId"].(string); id != "" {
				add(map[string]any{"kind": "task", "id": id})
			}
		}
	}
	for _, k := range []string{"text", "headline", "question", "note", "title", "detail"} {
		s := str(k)
		if s == "" {
			continue
		}
		for _, id := range taskRefRE.FindAllString(s, -1) {
			add(map[string]any{"kind": "task", "id": id})
		}
		for _, m := range prRefRE.FindAllStringSubmatch(s, -1) {
			add(map[string]any{"kind": "pr", "id": "#" + m[1], "url": m[0]})
		}
		for _, m := range prNumRE.FindAllStringSubmatch(s, -1) {
			add(map[string]any{"kind": "pr", "id": "#" + m[1]})
		}
		if k == "text" {
			for _, m := range commitRefRE.FindAllStringSubmatch(s, -1) {
				add(map[string]any{"kind": "commit", "id": shortSHA(m[1]), "sha": m[1]})
			}
		}
	}
	return out
}

// mentionIDs are the bots a message addresses: its explicit mentions, its `to`, a reassignment, and
// the recipients of a dispatch batch.
func mentionIDs(body map[string]any) []string {
	var ids []string
	for _, k := range []string{"to", "reassignedTo"} {
		if v, _ := body[k].(string); v != "" {
			ids = append(ids, v)
		}
	}
	collect := func(m map[string]any) {
		if v, _ := m["to"].(string); v != "" {
			ids = append(ids, v)
		}
	}
	switch items := body["items"].(type) {
	case []any:
		for _, it := range items {
			if m, ok := it.(map[string]any); ok {
				collect(m)
			}
		}
	case dispatchBatch:
		for _, m := range items {
			collect(m)
		}
	}
	return ids
}

// voice fills in a group message's speaker, mentions and refs where they are missing. It never fails:
// whatever cannot be worked out is left out (an unknown bot keeps its id as its name).
func voice(sp *speakers, m *model.Message) {
	project, ok := strings.CutPrefix(m.ConversationID, "group:")
	if !ok {
		return
	}
	if m.Body == nil {
		m.Body = map[string]any{}
	}
	if _, ok := m.Body["speaker"].(map[string]any); !ok {
		m.Body["speaker"] = sp.of(m.Author, project)
	}
	if _, ok := m.Body["mentions"]; !ok {
		m.Body["mentions"] = mentionsOf(sp.q, mentionIDs(m.Body))
	}
	m.Body["refs"] = refsOf(m.Body)
}

// stopLine is "I stopped, waiting for you": the reason stays in the sentence when it is short, its
// head ("合并没有完成") does when it carries a long tail, which goes to the detail.
func (f *flowTx) stopLine(reason string) chatLine {
	reason = strings.TrimSpace(reason)
	if short(reason) {
		return chatLine{Text: fmt.Sprintf("%s 我先停下了：%s，等你决定怎么处理", f.t.ID, reason)}
	}
	if head, _, ok := strings.Cut(reason, "："); ok && short(head) {
		return chatLine{Text: fmt.Sprintf("%s 我先停下了：%s，等你决定怎么处理", f.t.ID, head), Detail: reason}
	}
	return chatLine{Text: f.t.ID + " 我先停下了，等你决定怎么处理", Detail: reason}
}
