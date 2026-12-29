package store

import (
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"sort"
	"strings"
	"unicode"

	"cadora/internal/model"
)

const cadoraIssuesConfigKey = "cadora_issues"

type CadoraIssueInput struct {
	Kind, Area, Title, Body, Fields, TaskID, Source, Repo string
	Reviewed                                              bool
	SameAs, NotSame                                       []string
	// NoNew allows linking and retrying only: the result is "limited" when a new record would be made.
	NoNew bool
}

type CadoraIssueToken struct {
	Token   string `json:"token"`
	Updated int64  `json:"updated"`
}
type CadoraIssueTokenView struct {
	HasToken    bool   `json:"hasToken"`
	TokenMasked string `json:"tokenMasked"`
	Updated     int64  `json:"updatedAt"`
}

func normalizeIssueText(s string) string {
	return strings.Join(strings.Fields(strings.ToLower(strings.TrimSpace(s))), " ")
}
func issueFingerprint(in CadoraIssueInput) string {
	h := sha256.New()
	h.Write([]byte(normalizeIssueText(in.Kind)))
	h.Write([]byte("\x00"))
	h.Write([]byte(normalizeIssueText(in.Title)))
	h.Write([]byte("\x00"))
	h.Write([]byte(normalizeIssueText(in.Fields)))
	return hex.EncodeToString(h.Sum(nil))
}
func issueID(tx *sql.Tx) (string, error) {
	b := make([]byte, 12)
	if _, e := rand.Read(b); e != nil {
		return "", e
	}
	return "CI-" + hex.EncodeToString(b), nil
}

func scanCadoraIssue(sc interface{ Scan(...any) error }) (model.CadoraIssue, error) {
	var x model.CadoraIssue
	var reviewed int
	err := sc.Scan(&x.ID, &x.ProjectID, &x.Kind, &x.Area, &x.Title, &x.Body, &x.Fields, &x.TaskID, &x.Source, &x.Fingerprint, &x.Repo, &x.State, &reviewed, &x.IssueNumber, &x.IssueURL, &x.IssueState, &x.StateReason, &x.SyncedAt, &x.SyncError, &x.ErrorCode, &x.Error, &x.ErrorRaw, &x.Attempts, &x.ReportCount, &x.Created, &x.Updated)
	x.Reviewed = reviewed != 0
	return x, err
}

const cadoraIssueCols = `id,project_id,kind,area,title,body,fields,task_id,source,fingerprint,repo,state,reviewed,issue_number,issue_url,issue_state,state_reason,synced_at,sync_error,error_code,error,error_raw,attempts,report_count,created,updated`

func (s *Store) BeginCadoraIssue(projectID string, in CadoraIssueInput) (string, *model.CadoraIssue, []model.CadoraIssue, error) {
	var result string
	var out *model.CadoraIssue
	var similar []model.CadoraIssue
	err := s.write([]string{TopicIssues}, func(tx *sql.Tx) error {
		var exists int
		if err := tx.QueryRow(`SELECT count(*) FROM projects WHERE id=?`, projectID).Scan(&exists); err != nil {
			return err
		}
		if exists == 0 {
			return notFound("project", projectID)
		}
		if in.TaskID != "" {
			if err := tx.QueryRow(`SELECT count(*) FROM tasks WHERE id=? AND project_id=?`, in.TaskID, projectID).Scan(&exists); err != nil {
				return err
			}
			if exists == 0 {
				return notFound("task", in.TaskID)
			}
		}
		if in.Repo == "" {
			_ = tx.QueryRow(`SELECT repo FROM projects WHERE id=?`, projectID).Scan(&in.Repo)
		}
		fp := issueFingerprint(in)
		now := s.now()
		rows, err := tx.Query(`SELECT `+cadoraIssueCols+` FROM cadora_issues WHERE project_id=? AND fingerprint=? AND issue_state!='closed' ORDER BY created LIMIT 1`, projectID, fp)
		if err != nil {
			return err
		}
		if rows.Next() {
			x, e := scanCadoraIssue(rows)
			rows.Close()
			if e != nil {
				return e
			}
			if x.State == "failed" || (x.State == "submitting" && x.Updated+120000 < now) {
				r, e := tx.Exec(`UPDATE cadora_issues SET state='submitting',updated=?,attempts=attempts+1 WHERE id=? AND (state='failed' OR (state='submitting' AND updated+120000<?))`, now, x.ID, now)
				if e != nil {
					return e
				}
				n, _ := r.RowsAffected()
				if n == 1 {
					x.State = "submitting"
					x.Updated = now
					x.Attempts++
					result = "retry"
				} else {
					result = "pending"
				}
			} else {
				x.ReportCount++
				_, e := tx.Exec(`UPDATE cadora_issues SET report_count=report_count+1,updated=? WHERE id=?`, now, x.ID)
				if e != nil {
					return e
				}
				x.Updated = now
				result = "linked"
			}
			out = &x
			return nil
		}
		rows.Close()
		// Explicit associations are accepted only for this project's open records.
		for _, id := range in.SameAs {
			var x model.CadoraIssue
			x, e := scanCadoraIssue(tx.QueryRow(`SELECT `+cadoraIssueCols+` FROM cadora_issues WHERE id=? AND project_id=? AND issue_state!='closed'`, id, projectID))
			if e != nil {
				if errors.Is(e, sql.ErrNoRows) {
					return notFound("cadora issue", id)
				}
				return e
			}
			x.ReportCount++
			if _, e = tx.Exec(`UPDATE cadora_issues SET report_count=report_count+1,updated=? WHERE id=?`, now, id); e != nil {
				return e
			}
			out = &x
			result = "linked"
			return nil
		}
		rows, err = tx.Query(`SELECT `+cadoraIssueCols+` FROM cadora_issues WHERE project_id=? AND issue_state!='closed' AND (state='submitting' OR state='failed')`, projectID)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			x, e := scanCadoraIssue(rows)
			if e != nil {
				return e
			}
			if containsIssueID(in.NotSame, x.ID) {
				continue
			}
			if issueSimilar(in.Title, in.Area, x.Title, x.Area) {
				similar = append(similar, x)
			}
		}
		if e := rows.Err(); e != nil {
			return e
		}
		if len(similar) > 0 {
			result = "similar"
			return nil
		}
		if in.NoNew {
			result = "limited"
			return nil
		}
		id, e := issueID(tx)
		if e != nil {
			return e
		}
		fields := in.Fields
		if fields == "" {
			fields = "{}"
		}
		_, e = tx.Exec(`INSERT INTO cadora_issues(id,project_id,kind,area,title,body,fields,task_id,source,fingerprint,repo,state,reviewed,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, projectID, in.Kind, in.Area, in.Title, in.Body, fields, in.TaskID, in.Source, fp, in.Repo, "submitting", boolInt(in.Reviewed), now, now)
		if e != nil {
			return e
		}
		x, e := scanCadoraIssue(tx.QueryRow(`SELECT `+cadoraIssueCols+` FROM cadora_issues WHERE id=?`, id))
		if e != nil {
			return e
		}
		out = &x
		result = "created"
		return nil
	})
	return result, out, similar, err
}
func boolInt(v bool) int {
	if v {
		return 1
	}
	return 0
}
func containsIssueID(a []string, v string) bool {
	for _, x := range a {
		if x == v {
			return true
		}
	}
	return false
}
func issueSimilar(a, area, b, barea string) bool {
	sa := shingles(normalizeIssueText(a))
	sb := shingles(normalizeIssueText(b))
	if len(sa) == 0 || len(sb) == 0 {
		return false
	}
	n := 0
	for x := range sa {
		if sb[x] {
			n++
		}
	}
	score := float64(n) / float64(len(sa)+len(sb)-n)
	threshold := 0.6
	if area != "" && area == barea {
		threshold = .35
	}
	return score >= threshold
}
func shingles(s string) map[string]bool {
	r := []rune(s)
	m := map[string]bool{}
	for i := 0; i+1 < len(r); i++ {
		if unicode.IsSpace(r[i]) && unicode.IsSpace(r[i+1]) {
			continue
		}
		m[string(r[i:i+2])] = true
	}
	return m
}

func (s *Store) RetryCadoraIssue(projectID, id string) (*model.CadoraIssue, error) {
	var out *model.CadoraIssue
	err := s.write([]string{TopicIssues}, func(tx *sql.Tx) error {
		now := s.now()
		r, e := tx.Exec(`UPDATE cadora_issues SET state='submitting',updated=?,attempts=attempts+1 WHERE id=? AND project_id=? AND (state='failed' OR (state='submitting' AND updated+?<?))`, now, id, projectID, cadoraIssueStaleMS, now)
		if e != nil {
			return e
		}
		if n, _ := r.RowsAffected(); n == 0 {
			var st string
			e = tx.QueryRow(`SELECT state FROM cadora_issues WHERE id=? AND project_id=?`, id, projectID).Scan(&st)
			if errors.Is(e, sql.ErrNoRows) {
				return notFound("cadora issue", id)
			}
			if e == nil && st != "failed" {
				return fail(409, "NOT_RETRYABLE", "issue is not failed")
			}
			return e
		}
		x, e := scanCadoraIssue(tx.QueryRow(`SELECT `+cadoraIssueCols+` FROM cadora_issues WHERE id=?`, id))
		out = &x
		return e
	})
	return out, err
}
func (s *Store) FinishCadoraIssue(projectID, id string, number int, url, state string) (*model.CadoraIssue, error) {
	return s.updateIssue(projectID, id, `state='submitted',issue_number=?,issue_url=?,issue_state=?,state_reason='',error_code='',error='',error_raw=''`, number, url, state)
}
func (s *Store) FailCadoraIssue(projectID, id, code, msg, raw string) (*model.CadoraIssue, error) {
	return s.updateIssue(projectID, id, `state='failed',error_code=?,error=?,error_raw=?`, code, msg, raw)
}
func (s *Store) MarkReviewed(projectID, id string) (*model.CadoraIssue, error) {
	return s.updateIssue(projectID, id, `reviewed=1`)
}
func (s *Store) updateIssue(projectID, id, set string, args ...any) (*model.CadoraIssue, error) {
	var out *model.CadoraIssue
	err := s.write([]string{TopicIssues}, func(tx *sql.Tx) error {
		q := `UPDATE cadora_issues SET ` + set + `,updated=? WHERE id=? AND project_id=?`
		args = append(args, s.now(), id, projectID)
		r, e := tx.Exec(q, args...)
		if e != nil {
			return e
		}
		if n, _ := r.RowsAffected(); n == 0 {
			return notFound("cadora issue", id)
		}
		x, e := scanCadoraIssue(tx.QueryRow(`SELECT `+cadoraIssueCols+` FROM cadora_issues WHERE id=?`, id))
		out = &x
		return e
	})
	return out, err
}

type CadoraIssueSync struct {
	IssueNumber                                  int
	IssueURL, IssueState, StateReason, SyncError string
	SyncedAt                                     int64
}

// cadoraIssueStaleMS is how long a submission may stay in submitting before it counts as interrupted.
const cadoraIssueStaleMS = 120000

// CadoraIssueInterrupted reports whether a submission was cut off (a restart, a lost request).
func (s *Store) CadoraIssueInterrupted(x model.CadoraIssue) bool {
	return x.State == "submitting" && x.Updated+cadoraIssueStaleMS < s.now()
}

func (s *Store) SaveSync(projectID, id string, in CadoraIssueSync) (*model.CadoraIssue, error) {
	// A failed sync keeps the time of the last one that worked.
	if in.SyncedAt == 0 && in.SyncError == "" {
		in.SyncedAt = s.now()
	}
	return s.updateIssue(projectID, id, `issue_number=?,issue_url=?,issue_state=?,state_reason=?,synced_at=?,sync_error=?`, in.IssueNumber, in.IssueURL, in.IssueState, in.StateReason, in.SyncedAt, in.SyncError)
}
func (s *Store) ListCadoraIssues(projectID string) ([]model.CadoraIssue, error) {
	if _, e := s.Project(projectID); e != nil {
		return nil, e
	}
	rows, e := s.db.Query(`SELECT `+cadoraIssueCols+` FROM cadora_issues WHERE project_id=? ORDER BY created DESC LIMIT 200`, projectID)
	if e != nil {
		return nil, e
	}
	defer rows.Close()
	var out []model.CadoraIssue
	for rows.Next() {
		x, e := scanCadoraIssue(rows)
		if e != nil {
			return nil, e
		}
		out = append(out, x)
	}
	return out, rows.Err()
}
func (s *Store) GetCadoraIssue(projectID, id string) (*model.CadoraIssue, error) {
	x, e := scanCadoraIssue(s.db.QueryRow(`SELECT `+cadoraIssueCols+` FROM cadora_issues WHERE id=? AND project_id=?`, id, projectID))
	if errors.Is(e, sql.ErrNoRows) {
		return nil, notFound("cadora issue", id)
	}
	return &x, e
}
func (s *Store) DeleteFailed(projectID, id string) error {
	return s.write([]string{TopicIssues}, func(tx *sql.Tx) error {
		r, e := tx.Exec(`DELETE FROM cadora_issues WHERE id=? AND project_id=? AND (state='failed' OR (state='submitting' AND updated+?<?))`, id, projectID, cadoraIssueStaleMS, s.now())
		if e != nil {
			return e
		}
		if n, _ := r.RowsAffected(); n == 0 {
			var st string
			e = tx.QueryRow(`SELECT state FROM cadora_issues WHERE id=? AND project_id=?`, id, projectID).Scan(&st)
			if errors.Is(e, sql.ErrNoRows) {
				return notFound("cadora issue", id)
			}
			if e == nil {
				return fail(409, "NOT_FAILED", "only failed issues may be deleted")
			}
			return e
		}
		return nil
	})
}

func (s *Store) CadoraIssueToken() (string, int64, error) {
	var raw string
	e := s.db.QueryRow(`SELECT value FROM config WHERE key=?`, cadoraIssuesConfigKey).Scan(&raw)
	if errors.Is(e, sql.ErrNoRows) {
		return "", 0, nil
	}
	if e != nil {
		return "", 0, e
	}
	var t CadoraIssueToken
	if e = json.Unmarshal([]byte(raw), &t); e != nil {
		return "", 0, e
	}
	return t.Token, t.Updated, nil
}
func (s *Store) SaveCadoraIssueToken(token string, clear bool) (CadoraIssueTokenView, error) {
	old, _, e := s.CadoraIssueToken()
	if e != nil {
		return CadoraIssueTokenView{}, e
	}
	if clear {
		token = ""
	} else if token == "" {
		token = old
	}
	t := CadoraIssueToken{Token: token, Updated: s.now()}
	raw, _ := json.Marshal(t)
	e = s.write([]string{"config"}, func(tx *sql.Tx) error {
		_, e := tx.Exec(`INSERT INTO config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, cadoraIssuesConfigKey, string(raw))
		return e
	})
	return cadoraIssueTokenView(t), e
}
func cadoraIssueTokenView(t CadoraIssueToken) CadoraIssueTokenView {
	return CadoraIssueTokenView{HasToken: t.Token != "", TokenMasked: maskKey(t.Token), Updated: t.Updated}
}

func normalizeRepo(v string) string {
	v = strings.TrimSpace(strings.ToLower(v))
	v = strings.TrimSuffix(v, ".git")
	v = strings.TrimSuffix(v, "/")
	v = strings.TrimPrefix(v, "https://")
	v = strings.TrimPrefix(v, "http://")
	v = strings.TrimPrefix(v, "ssh://git@")
	v = strings.TrimPrefix(v, "git@")
	v = strings.TrimPrefix(v, "github.com:")
	v = strings.TrimPrefix(v, "github.com/")
	return v
}
func IsCadoraProject(project any, targetRepo string) bool {
	var repo string
	switch p := project.(type) {
	case model.Project:
		repo = p.Repo
	case *model.Project:
		if p != nil {
			repo = p.Repo
		}
	case string:
		repo = p
	}
	return normalizeRepo(repo) == normalizeRepo(targetRepo)
}

func (s *Store) CadoraIssueTerms(projectID string) ([]string, error) {
	if _, e := s.Project(projectID); e != nil {
		return nil, e
	}
	set := map[string]bool{}
	add := func(v string) {
		if strings.TrimSpace(v) != "" {
			set[strings.TrimSpace(v)] = true
		}
	}
	rows, e := s.db.Query(`SELECT id,name,repo FROM projects`)
	if e != nil {
		return nil, e
	}
	for rows.Next() {
		var a, b, c string
		if e = rows.Scan(&a, &b, &c); e != nil {
			rows.Close()
			return nil, e
		}
		add(a)
		add(b)
		add(c)
		parts := strings.Split(normalizeRepo(c), "/")
		if len(parts) > 0 {
			add(parts[0])
		}
		if len(parts) > 1 {
			add(parts[len(parts)-1])
		}
	}
	if e = rows.Err(); e != nil {
		rows.Close()
		return nil, e
	}
	rows.Close()
	rows, e = s.db.Query(`SELECT id,name,labels FROM spaces`)
	if e != nil {
		return nil, e
	}
	for rows.Next() {
		var a, b, c string
		if e = rows.Scan(&a, &b, &c); e != nil {
			rows.Close()
			return nil, e
		}
		add(a)
		add(b)
		var labels []string
		if err := json.Unmarshal([]byte(c), &labels); err != nil {
			return nil, fmt.Errorf("decode space labels: %w", err)
		}
		for _, x := range labels {
			add(x)
		}
	}
	if e = rows.Err(); e != nil {
		rows.Close()
		return nil, e
	}
	rows.Close()
	rows, e = s.db.Query(`SELECT DISTINCT engine FROM engine_accounts`)
	if e != nil {
		return nil, e
	}
	for rows.Next() {
		var x string
		if e = rows.Scan(&x); e != nil {
			rows.Close()
			return nil, e
		}
		add(x)
	}
	if e = rows.Err(); e != nil {
		rows.Close()
		return nil, e
	}
	rows.Close()
	rows, e = s.db.Query(`SELECT name FROM users`)
	if e != nil {
		return nil, e
	}
	for rows.Next() {
		var x string
		if e = rows.Scan(&x); e != nil {
			rows.Close()
			return nil, e
		}
		add(x)
	}
	rows.Close()
	rows, e = s.db.Query(`SELECT title FROM tasks WHERE project_id=?`, projectID)
	if e != nil {
		return nil, e
	}
	for rows.Next() {
		var x string
		if e = rows.Scan(&x); e != nil {
			rows.Close()
			return nil, e
		}
		add(x)
	}
	rows.Close()
	out := make([]string, 0, len(set))
	for x := range set {
		out = append(out, x)
	}
	sort.Strings(out)
	return out, nil
}

// CadoraIssueTokenLogKey is the only token-derived value suitable for logs.
func CadoraIssueTokenLogKey(token string) string { return logKey(token) }

// CadoraIssueTokenView returns the redacted settings representation.
func (s *Store) CadoraIssueTokenView() (CadoraIssueTokenView, error) {
	token, updated, err := s.CadoraIssueToken()
	if err != nil {
		return CadoraIssueTokenView{}, err
	}
	return cadoraIssueTokenView(CadoraIssueToken{Token: token, Updated: updated}), nil
}

// DeleteFailedCadoraIssue is the descriptive alias used by API callers.
func (s *Store) DeleteFailedCadoraIssue(projectID, id string) error {
	return s.DeleteFailed(projectID, id)
}
