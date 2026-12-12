package store

import (
	"database/sql"
	"regexp"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

// ---------- project memory: facts the person mentioned, for later (design §7.7) ----------

// Memory is one remembered item: a constraint (the person's own words) or a fact.
type Memory struct {
	ID      string   `json:"id"`
	Kind    string   `json:"kind"` // constraint | fact
	Text    string   `json:"text"`
	Tags    []string `json:"tags"`
	State   string   `json:"state"`  // active | suggested
	Source  string   `json:"source"` // pm | investigate | user
	Created int64    `json:"created"`
}

// secretRe catches text that looks like it carries a credential. Memory is plain text in the database and
// goes into prompts, so it must never hold one.
var secretRe = regexp.MustCompile(`(?i)(password|passwd|pwd|secret|token|api[_-]?key|private[_-]?key|密码|口令|密钥|令牌)\s*(is|=|:|：|是)\s*\S{4,}` +
	`|\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,})` +
	`|-----BEGIN [A-Z ]*PRIVATE KEY-----`)

// Remember stores a fact. suggested facts (from an investigation) wait for the person before they count.
func (s *Store) Remember(projectID, text string, tags []string, sourceMsg, source string, suggested bool) (*Memory, error) {
	text = strings.TrimSpace(text)
	if text == "" || utf8.RuneCountInString(text) > 500 {
		return nil, fail(400, "INVALID", "memory must be 1 to 500 characters")
	}
	if secretRe.MatchString(text) {
		return nil, fail(400, "SECRET", "看起来带着密码或密钥，不能记：记忆是明文，会进到 bot 的提示里。只记在哪、叫什么，密钥放在空间的环境变量里")
	}
	clean := []string{}
	for _, t := range tags {
		if t = strings.TrimSpace(strings.ReplaceAll(t, ",", " ")); t != "" && len(clean) < 8 {
			clean = append(clean, t)
		}
	}
	state := "active"
	if suggested {
		state = "suggested"
	}
	m := &Memory{Kind: "fact", Text: text, Tags: clean, State: state, Source: source, Created: s.now()}
	err := s.write([]string{TopicProjects}, func(tx *sql.Tx) error {
		var id string
		if err := tx.QueryRow("SELECT id FROM constraints WHERE project_id=? AND kind='fact' AND text=? AND state IN ('active','suggested')", projectID, text).Scan(&id); err == nil {
			m.ID = id
			return nil
		}
		id, err := nextFreeID(tx, "constraint", "K-", "constraints")
		if err != nil {
			return err
		}
		m.ID = id
		_, err = tx.Exec("INSERT INTO constraints(id,project_id,text,source_msg_id,state,created,kind,tags,source) VALUES(?,?,?,?,?,?,'fact',?,?)",
			id, projectID, text, sourceMsg, state, m.Created, strings.Join(clean, ","), source)
		return err
	})
	return m, err
}

// Memories lists a project's memory, newest first: constraints and facts, active and suggested.
func (s *Store) Memories(projectID string) ([]Memory, error) {
	rows, err := s.db.Query("SELECT id, kind, text, tags, state, source, created FROM constraints WHERE project_id=? AND state IN ('active','suggested') ORDER BY created DESC", projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Memory{}
	for rows.Next() {
		var m Memory
		var tags string
		if err := rows.Scan(&m.ID, &m.Kind, &m.Text, &tags, &m.State, &m.Source, &m.Created); err != nil {
			return nil, err
		}
		m.Tags = []string{}
		if tags != "" {
			m.Tags = strings.Split(tags, ",")
		}
		out = append(out, m)
	}
	return out, rows.Err()
}

// Facts are the project's active facts, newest first, at most n.
func (s *Store) Facts(projectID string, n int) ([]Memory, error) {
	all, err := s.Memories(projectID)
	if err != nil {
		return nil, err
	}
	out := []Memory{}
	for _, m := range all {
		if m.Kind == "fact" && m.State == "active" && len(out) < n {
			out = append(out, m)
		}
	}
	return out, nil
}

// Recall finds active facts matching a query: by shared words and, for Chinese, shared character pairs,
// so "线上环境" finds "线上部署在腾讯云". Best matches first, at most n.
func (s *Store) Recall(projectID, query string, n int) ([]Memory, error) {
	facts, err := s.Facts(projectID, 1000)
	if err != nil {
		return nil, err
	}
	keys := recallKeys(query)
	type scored struct {
		m     Memory
		score int
	}
	var hits []scored
	for _, m := range facts {
		hay := strings.ToLower(m.Text + " " + strings.Join(m.Tags, " "))
		score := 0
		for _, k := range keys {
			if strings.Contains(hay, k) {
				score++
			}
		}
		if score > 0 {
			hits = append(hits, scored{m, score})
		}
	}
	sort.SliceStable(hits, func(i, j int) bool { return hits[i].score > hits[j].score })
	out := []Memory{}
	for _, h := range hits {
		if len(out) < n {
			out = append(out, h.m)
		}
	}
	return out, nil
}

// recallKeys splits a query into lowercase words, and Han runs into overlapping character pairs.
func recallKeys(q string) []string {
	var keys []string
	seen := map[string]bool{}
	add := func(k string) {
		if k != "" && !seen[k] {
			seen[k] = true
			keys = append(keys, k)
		}
	}
	var word, han []rune
	flush := func() {
		if len(word) >= 2 {
			add(strings.ToLower(string(word)))
		}
		if len(han) == 1 {
			add(string(han))
		}
		for i := 0; i+1 < len(han); i++ {
			add(string(han[i : i+2]))
		}
		word, han = nil, nil
	}
	for _, r := range q {
		switch {
		case unicode.Is(unicode.Han, r):
			if len(word) > 0 {
				w := han
				flush()
				han = w
			}
			han = append(han, r)
		case unicode.IsLetter(r) || unicode.IsDigit(r) || r == '-' || r == '_' || r == '.' || r == '/':
			if len(han) > 0 {
				flush()
			}
			word = append(word, r)
		default:
			flush()
		}
	}
	flush()
	return keys
}

// SetMemoryState confirms a suggested memory (active) or deletes one (deleted).
func (s *Store) SetMemoryState(projectID, id, state string) error {
	if state != "active" && state != "deleted" {
		return fail(400, "INVALID", "state must be active or deleted")
	}
	return s.write([]string{TopicProjects}, func(tx *sql.Tx) error {
		res, err := tx.Exec("UPDATE constraints SET state=? WHERE id=? AND project_id=? AND state IN ('active','suggested')", state, id, projectID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return notFound("memory", id)
		}
		return nil
	})
}
