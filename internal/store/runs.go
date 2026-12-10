package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"cadora/internal/brand"
	"cadora/internal/model"
)

// Space node protocol, control-plane side (design §5): a space joins with a one-time invite, says hello,
// takes one run at a time per free slot, streams events (which double as the heartbeat) and reports a result.
// No leases or fingerprints: liveness is "when did this run last report", checked by Sweep.

const (
	SpaceOfflineAfter = 90 * time.Second  // no hello/next/events for this long → offline
	RunLostAfter      = 120 * time.Second // a running run silent for this long → lost
	MaxAttempts       = 3                 // lost this many times → stop retrying and ask the person
	inviteTTL         = 24 * time.Hour
)

// RunSpec is everything a space needs to execute a run. It is the wire format of /space/v1/next.
type RunSpec struct {
	RunID     string     `json:"runId"`
	Kind      string     `json:"kind"`
	TaskID    string     `json:"taskId"`
	ProjectID string     `json:"projectId"`
	Attempt   int        `json:"attempt"`
	Repo      RepoSpec   `json:"repo"`
	Engine    EngineSpec `json:"engine"`
	Brief     string     `json:"brief"`
}

type RepoSpec struct {
	URL    string `json:"url"`
	Target string `json:"target"` // branch the task starts from and later merges into
	Branch string `json:"branch"` // the task's own branch
}

type EngineSpec struct {
	Key        string `json:"key"`
	Model      string `json:"model,omitempty"`
	Command    string `json:"command,omitempty"` // script engine only
	MaxMinutes int    `json:"maxMinutes"`
	MaxTurns   int    `json:"maxTurns,omitempty"`
}

// Detected is what a space reports about itself.
type Detected struct {
	OS      string   `json:"os"`
	Arch    string   `json:"arch"`
	CPUs    int      `json:"cpus"`
	MemoryM int64    `json:"memoryMB"`
	Docker  bool     `json:"docker"`
	Browser bool     `json:"browser"`
	Engines []string `json:"engines"` // engine keys whose CLI is installed
}

// RunEvent is one item a space sends while a run is going.
type RunEvent struct {
	Kind    string  `json:"kind"` // log, activity, usage, quota
	Text    string  `json:"text,omitempty"`
	At      int64   `json:"at,omitempty"`
	ResetAt int64   `json:"resetAt,omitempty"` // ms
	CostUSD float64 `json:"costUSD,omitempty"`
}

// RunResult is a space's final report on a run.
type RunResult struct {
	Outcome      string  `json:"outcome"` // succeeded, failed, quota
	Summary      string  `json:"summary"`
	Commits      int     `json:"commits"`
	FilesChanged int     `json:"filesChanged"`
	BaseSHA      string  `json:"baseSha,omitempty"`
	HeadSHA      string  `json:"headSha,omitempty"`
	Pushed       bool    `json:"pushed"`
	CostUSD      float64 `json:"costUSD,omitempty"`
	ResetAt      int64   `json:"resetAt,omitempty"` // ms, when quota comes back
}

// ---------- invites and joining ----------

// CreateInvite returns a one-time code a machine uses to join as a space.
func (s *Store) CreateInvite() (string, error) {
	code := RandomSecret("inv_")
	err := s.write(nil, func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO space_invites(code_hash,created,expires) VALUES(?,?,?)", secretHash(code), s.now(), s.Now().Add(inviteTTL).UnixMilli())
		return err
	})
	return code, err
}

var slugUnsafe = regexp.MustCompile(`[^a-z0-9-]+`)

// JoinSpace trades an invite for a long-lived space token. The token is shown once and stored only as a hash.
func (s *Store) JoinSpace(invite, name string, slots int, labels []string, det Detected) (id, token string, err error) {
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 32 {
		return "", "", fail(400, "INVALID", "space name must be 1 to 32 characters")
	}
	if slots < 1 || slots > 16 {
		return "", "", fail(400, "INVALID", "slots must be 1 to 16")
	}
	token = RandomSecret("spc_")
	err = s.write([]string{TopicSpaces}, func(tx *sql.Tx) error {
		var expires int64
		var used int
		err := tx.QueryRow("SELECT expires, used FROM space_invites WHERE code_hash=?", secretHash(invite)).Scan(&expires, &used)
		if errors.Is(err, sql.ErrNoRows) || (err == nil && (used == 1 || expires < s.now())) {
			return fail(403, "INVITE", "this invite code is unknown, used or expired; create a new one in Spaces")
		}
		if err != nil {
			return err
		}
		base := strings.Trim(slugUnsafe.ReplaceAllString(strings.ToLower(name), "-"), "-")
		if base == "" {
			base = "space"
		}
		id = base
		for i := 2; ; i++ {
			var n int
			tx.QueryRow("SELECT COUNT(*) FROM spaces WHERE id=?", id).Scan(&n)
			if n == 0 {
				break
			}
			id = fmt.Sprintf("%s-%d", base, i)
		}
		if labels == nil {
			labels = []string{}
		}
		if _, err := tx.Exec("UPDATE space_invites SET used=1 WHERE code_hash=?", secretHash(invite)); err != nil {
			return err
		}
		_, err = tx.Exec("INSERT INTO spaces(id,name,token_hash,state,last_seen,labels,slots,cpu,memory,detected) VALUES(?,?,?,?,?,?,?,?,?,?)",
			id, name, secretHash(token), "online", s.now(), encodeJSON(labels), slots, describeCPU(det), describeMem(det), encodeJSON(det))
		if err != nil {
			return err
		}
		return syncEngines(tx, id, det, s.now())
	})
	return id, token, err
}

func describeCPU(d Detected) string {
	if d.CPUs == 0 {
		return ""
	}
	return fmt.Sprintf("%d 核 · %s/%s", d.CPUs, d.OS, d.Arch)
}

func describeMem(d Detected) string {
	if d.MemoryM == 0 {
		return ""
	}
	if d.MemoryM >= 1024 {
		return fmt.Sprintf("%.0f GB", float64(d.MemoryM)/1024)
	}
	return fmt.Sprintf("%d MB", d.MemoryM)
}

// syncEngines records which engines a space can run. A limited account stays limited until its reset time.
func syncEngines(tx *sql.Tx, spaceID string, det Detected, now int64) error {
	have := map[string]bool{}
	for _, e := range det.Engines {
		have[e] = true
	}
	for _, key := range []string{"claude", "codex", "opencode", "script"} {
		state := "missing"
		if have[key] {
			state = "ok"
		}
		if key == "script" && !have[key] {
			continue
		}
		if _, err := tx.Exec(`INSERT INTO engine_accounts(space_id,engine,state,limited_until) VALUES(?,?,?,0)
			ON CONFLICT(space_id,engine) DO UPDATE SET state = CASE WHEN engine_accounts.state='limited' AND engine_accounts.limited_until > ? THEN 'limited' ELSE excluded.state END`,
			spaceID, engineLabel(key), state, now); err != nil {
			return err
		}
	}
	return nil
}

// Engine accounts are shown by label (as in the demo data); runs refer to engines by key.
func engineLabel(key string) string {
	switch key {
	case "claude":
		return "Claude Code"
	case "codex":
		return "Codex"
	case "opencode":
		return "OpenCode"
	case "script":
		return "脚本"
	}
	return key
}

// SpaceByToken authenticates a space.
func (s *Store) SpaceByToken(token string) (string, error) {
	var id, state string
	err := s.db.QueryRow("SELECT id, state FROM spaces WHERE token_hash=?", secretHash(token)).Scan(&id, &state)
	if errors.Is(err, sql.ErrNoRows) {
		return "", fail(401, "UNAUTHORIZED", "unknown space token; join again with a new invite")
	}
	if err == nil && state == "disabled" {
		return "", fail(403, "DISABLED", "this space is disabled")
	}
	return id, err
}

// Hello marks a space online, updates what it can do, and returns runs it should kill:
// ones it still runs but the control plane has already given up on (lost, canceled, or reassigned).
func (s *Store) Hello(spaceID, version string, det Detected, running []string) ([]string, error) {
	var kill []string
	err := s.write([]string{TopicSpaces}, func(tx *sql.Tx) error {
		now := s.now()
		if _, err := tx.Exec("UPDATE spaces SET state='online', last_seen=?, version=?, detected=?, cpu=?, memory=? WHERE id=?",
			now, version, encodeJSON(det), describeCPU(det), describeMem(det), spaceID); err != nil {
			return err
		}
		for _, id := range running {
			var state, sp string
			err := tx.QueryRow("SELECT state, space_id FROM runs WHERE id=?", id).Scan(&state, &sp)
			if err != nil || state != "running" || sp != spaceID {
				kill = append(kill, id)
			}
		}
		return syncEngines(tx, spaceID, det, now)
	})
	return kill, err
}

func (s *Store) touchSpace(tx *sql.Tx, spaceID string) error {
	_, err := tx.Exec("UPDATE spaces SET state='online', last_seen=? WHERE id=? AND state<>'disabled'", s.now(), spaceID)
	return err
}

// ---------- creating work ----------

var projectSlug = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)

// CreateProject adds a project bound to a git repository, with a PM and one dev bot to start with.
func (s *Store) CreateProject(id, name, repo, target string) (*model.Project, error) {
	id = strings.ToLower(strings.TrimSpace(id))
	if !projectSlug.MatchString(id) {
		return nil, fail(400, "INVALID", "project id must be lowercase letters, digits and dashes")
	}
	repo = strings.TrimSpace(repo)
	if repo == "" {
		return nil, fail(400, "INVALID", "repository URL is required")
	}
	if target == "" {
		target = "main"
	}
	if strings.TrimSpace(name) == "" {
		name = id
	}
	settings := model.ProjectSettings{DesignStage: true, MergeMode: "pr", ReworkCap: 3, HumanWipCap: 4, ApprovalTimeout: "wait", DailyBudget: 20, DevSpaces: []string{}, VerifySpaces: []string{}}
	err := s.write([]string{TopicProjects, TopicBots}, func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO projects(id,name,repo,target_branch,settings,created) VALUES(?,?,?,?,?,?)", id, name, repo, target, encodeJSON(settings), s.now())
		if err != nil {
			if strings.Contains(err.Error(), "UNIQUE") {
				return fail(409, "EXISTS", "project %s already exists", id)
			}
			return err
		}
		for i, b := range []model.Bot{
			{ID: id + "-pm", Role: "pm", Name: "PM", Engine: "DeepSeek", Avatar: model.Avatar{Seed: 7, Shape: "squircle"}},
			{ID: id + "-dev-1", Role: "dev", Name: "开发-1", Engine: "Claude Code", EngineKey: "claude", Avatar: model.Avatar{Seed: 5, Shape: "round"}},
		} {
			if _, err := tx.Exec("INSERT INTO bots("+botCols+",position) VALUES(?,?,?,?,?,'','','idle','','',0,0,1,?,?,?)",
				b.ID, id, b.Role, b.Name, b.Engine, encodeJSON(b.Avatar), b.EngineKey, i); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.Project(id)
}

// AssignSpace lets a space run a project's work.
func (s *Store) AssignSpace(projectID, spaceID string) error {
	return s.write([]string{TopicSpaces}, func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT OR IGNORE INTO space_assignments(project_id,space_id) VALUES(?,?)", projectID, spaceID)
		if err != nil && strings.Contains(err.Error(), "FOREIGN KEY") {
			return fail(404, "NOT_FOUND", "project or space not found")
		}
		return err
	})
}

// CreateTask adds a task by hand and queues a dev run for the chosen bot (M1; PM triage creates tasks in M3).
func (s *Store) CreateTask(projectID, title, brief, botID string) (*model.Task, error) {
	title, brief = strings.TrimSpace(title), strings.TrimSpace(brief)
	if title == "" || utf8.RuneCountInString(title) > 120 {
		return nil, fail(400, "INVALID", "title must be 1 to 120 characters")
	}
	if utf8.RuneCountInString(brief) > 20000 {
		return nil, fail(400, "INVALID", "brief is too long")
	}
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	b, err := s.Bot(botID)
	if err != nil {
		return nil, err
	}
	if b.ProjectID != projectID || b.Role != "dev" {
		return nil, fail(400, "INVALID", "%s is not a dev bot of this project", botID)
	}
	if b.EngineKey == "" {
		return nil, fail(400, "INVALID", "bot %s has no engine that can run on a space", b.Name)
	}
	var id string
	err = s.write([]string{TopicTasks, TopicMessages}, func(tx *sql.Tx) error {
		var err error
		if id, err = nextID(tx, "task", "T-"); err != nil {
			return err
		}
		// Imported demo tasks use small numbers; skip past any id already taken.
		for {
			var n int
			tx.QueryRow("SELECT COUNT(*) FROM tasks WHERE id=?", id).Scan(&n)
			if n == 0 {
				break
			}
			if id, err = nextID(tx, "task", "T-"); err != nil {
				return err
			}
		}
		now := s.now()
		if _, err := tx.Exec("INSERT INTO tasks("+taskCols+") VALUES(?,?,'dev',?,'ready','',?,'[]','[]',0,?,'','','','[]',?,?)",
			id, projectID, title, botID, brand.BranchPrefix+id, now, brief); err != nil {
			return err
		}
		if err := queueRun(tx, now, id, "dev", botID); err != nil {
			return err
		}
		_, err = insertMessage(tx, now, "group:"+projectID, "system", "event", map[string]any{"text": fmt.Sprintf("新任务 %s：%s，排队等 %s 开工", id, title, b.Name)})
		return err
	})
	if err != nil {
		return nil, err
	}
	return s.Task(id)
}

func queueRun(tx *sql.Tx, now int64, taskID, kind, botID string) error {
	id, err := nextID(tx, "run", "R-")
	if err != nil {
		return err
	}
	for {
		var n int
		tx.QueryRow("SELECT COUNT(*) FROM runs WHERE id=?", id).Scan(&n)
		if n == 0 {
			break
		}
		if id, err = nextID(tx, "run", "R-"); err != nil {
			return err
		}
	}
	var engine string
	tx.QueryRow("SELECT engine FROM bots WHERE id=?", botID).Scan(&engine)
	_, err = tx.Exec("INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,summary) VALUES(?,?,?,?,'',?,'queued',0,?,'排队中')", id, taskID, kind, botID, engine, now)
	return err
}

// ---------- taking work ----------

// NextRun hands the oldest suitable queued run to a space, or returns nil when there is nothing for it.
// Suitable: the project lets this space do dev work, the bot's engine is usable there, and a slot is free.
func (s *Store) NextRun(spaceID string) (*RunSpec, error) {
	var spec *RunSpec
	err := s.write([]string{TopicTasks, TopicMessages, TopicBots, TopicSpaces}, func(tx *sql.Tx) error {
		if err := s.touchSpace(tx, spaceID); err != nil {
			return err
		}
		var slots, busy int
		var spaceName string
		if err := tx.QueryRow("SELECT slots, name FROM spaces WHERE id=?", spaceID).Scan(&slots, &spaceName); err != nil {
			return err
		}
		tx.QueryRow("SELECT COUNT(*) FROM runs WHERE space_id=? AND state='running'", spaceID).Scan(&busy)
		if busy >= slots {
			return nil
		}
		rows, err := tx.Query(`SELECT r.id, r.task_id, r.kind, r.bot_id, r.attempt, t.project_id, t.title, t.brief, t.branch, t.criteria,
				b.name, b.engine, b.engine_key, b.model, p.repo, p.target_branch, p.settings
			FROM runs r JOIN tasks t ON t.id=r.task_id JOIN bots b ON b.id=r.bot_id JOIN projects p ON p.id=t.project_id
			WHERE r.state='queued' ORDER BY r.created, r.id`)
		if err != nil {
			return err
		}
		type cand struct {
			spec                    RunSpec
			title, botName, engine  string
			criteria, settings, brf string
		}
		var cands []cand
		for rows.Next() {
			var c cand
			var model_ string
			if err := rows.Scan(&c.spec.RunID, &c.spec.TaskID, &c.spec.Kind, &c.spec.Engine.Key, &c.spec.Attempt, &c.spec.ProjectID, &c.title, &c.brf, &c.spec.Repo.Branch, &c.criteria,
				&c.botName, &c.engine, &c.spec.Engine.Key, &model_, &c.spec.Repo.URL, &c.spec.Repo.Target, &c.settings); err != nil {
				rows.Close()
				return err
			}
			c.spec.Engine.Model = model_
			cands = append(cands, c)
		}
		rows.Close()
		var botID string
		for _, c := range cands {
			if !spaceAllowed(tx, c.spec.ProjectID, spaceID, c.settings) {
				continue
			}
			var state string
			var until int64
			if err := tx.QueryRow("SELECT state, limited_until FROM engine_accounts WHERE space_id=? AND engine=?", spaceID, engineLabel(c.spec.Engine.Key)).Scan(&state, &until); err != nil || state != "ok" {
				continue
			}
			tx.QueryRow("SELECT bot_id FROM runs WHERE id=?", c.spec.RunID).Scan(&botID)
			sp := c.spec
			sp.Engine.MaxMinutes = 60
			if sp.Engine.Key == "script" {
				// The script engine runs the task's brief as a shell command (tests, simple chores).
				sp.Engine.Command = c.brf
			}
			var criteria []model.Criterion
			decodeJSON(c.criteria, &criteria)
			sp.Brief = renderBrief(c.spec.TaskID, c.title, c.brf, criteria, sp.Repo.Branch)
			spec = &sp
			now := s.now()
			if _, err := tx.Exec("UPDATE runs SET state='running', space_id=?, started=?, heartbeat=?, spec=?, summary='开工' WHERE id=?", spaceID, now, now, encodeJSON(sp), sp.RunID); err != nil {
				return err
			}
			if _, err := tx.Exec("UPDATE tasks SET state='developing', parked_reason='', updated=? WHERE id=? AND state IN ('ready','contracting','developing','parked')", now, sp.TaskID); err != nil {
				return err
			}
			if _, err := tx.Exec("UPDATE bots SET status='working', current_task_id=?, activity='准备工作区', space_id=?, last_seen=? WHERE id=?", sp.TaskID, spaceID, now, botID); err != nil {
				return err
			}
			text := fmt.Sprintf("%s 开始开发：%s（%s @ %s）", sp.TaskID, c.botName, c.engine, spaceName)
			if sp.Attempt > 1 {
				text += fmt.Sprintf("，第 %d 次尝试", sp.Attempt)
			}
			_, err := insertMessage(tx, now, "group:"+sp.ProjectID, "system", "event", map[string]any{"text": text})
			return err
		}
		return nil
	})
	return spec, err
}

// spaceAllowed: the project's dev spaces if it names any, otherwise every space assigned to the project.
func spaceAllowed(tx *sql.Tx, projectID, spaceID, settingsJSON string) bool {
	var st model.ProjectSettings
	decodeJSON(settingsJSON, &st)
	if len(st.DevSpaces) > 0 {
		return contains(st.DevSpaces, spaceID)
	}
	var n int
	tx.QueryRow("SELECT COUNT(*) FROM space_assignments WHERE project_id=? AND space_id=?", projectID, spaceID).Scan(&n)
	return n > 0
}

// renderBrief is the dev bot's instructions (the Template slot's default; design §7.3, reduced for M1).
func renderBrief(taskID, title, brief string, criteria []model.Criterion, branch string) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# 任务 %s：%s\n\n", taskID, title)
	if brief != "" {
		b.WriteString(brief + "\n\n")
	}
	if len(criteria) > 0 {
		b.WriteString("## 验收标准\n")
		for _, c := range criteria {
			fmt.Fprintf(&b, "- %s：%s\n", c.ID, c.Text)
		}
		b.WriteString("\n")
	}
	fmt.Fprintf(&b, `## 工作方式
- 你在仓库的独立工作区里，当前分支是 %s。只在这个分支上工作，不要切换或修改其他分支，不要 push。
- 改完后用清楚的提交信息 git commit（可以多次提交）。
- 不要写确认类的话，做完后用两三句话说明改了什么、怎么验证的。
`, branch)
	return b.String()
}

// ---------- while running ----------

func (s *Store) logPath(runID string) string {
	dir := s.DataDir
	if dir == "" {
		dir = os.TempDir()
	}
	return filepath.Join(dir, "runs", runID, "log.txt")
}

func (s *Store) ownRun(tx *sql.Tx, spaceID, runID string) (state string, err error) {
	var sp string
	err = tx.QueryRow("SELECT state, space_id FROM runs WHERE id=?", runID).Scan(&state, &sp)
	if errors.Is(err, sql.ErrNoRows) || (err == nil && sp != spaceID) {
		return "", fail(404, "NOT_FOUND", "run %s is not running on this space", runID)
	}
	return state, err
}

// RunEvents records progress. It returns cancel=true when the space should stop the run.
func (s *Store) RunEvents(spaceID, runID string, evs []RunEvent) (bool, error) {
	cancel := false
	var lines []string
	err := s.write([]string{TopicBots, TopicTasks, TopicSpaces}, func(tx *sql.Tx) error {
		state, err := s.ownRun(tx, spaceID, runID)
		if err != nil {
			return err
		}
		if state != "running" {
			cancel = true
			return nil
		}
		var c int
		tx.QueryRow("SELECT cancel FROM runs WHERE id=?", runID).Scan(&c)
		cancel = c == 1
		now := s.now()
		if err := s.touchSpace(tx, spaceID); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE runs SET heartbeat=? WHERE id=?", now, runID); err != nil {
			return err
		}
		var botID string
		tx.QueryRow("SELECT bot_id FROM runs WHERE id=?", runID).Scan(&botID)
		for _, e := range evs {
			switch e.Kind {
			case "log":
				lines = append(lines, e.Text)
			case "activity":
				act := truncate(e.Text, 40)
				tx.Exec("UPDATE bots SET activity=?, last_seen=? WHERE id=?", act, now, botID)
				tx.Exec("UPDATE runs SET summary=? WHERE id=?", act, runID)
			case "usage":
				tx.Exec("UPDATE runs SET cost=? WHERE id=?", e.CostUSD, runID)
			}
		}
		return nil
	})
	if err == nil && len(lines) > 0 {
		err = s.appendLog(runID, lines)
	}
	return cancel, err
}

func truncate(s string, n int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) <= n {
		return string(r)
	}
	return string(r[:n]) + "…"
}

func (s *Store) appendLog(runID string, lines []string) error {
	p := s.logPath(runID)
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		return err
	}
	f, err := os.OpenFile(p, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	defer f.Close()
	for _, l := range lines {
		if _, err := f.WriteString(l + "\n"); err != nil {
			return err
		}
	}
	return nil
}

// RunLog returns the last lines of a run's log.
func (s *Store) RunLog(runID string, last int) ([]string, error) {
	if _, err := s.runState(runID); err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(s.logPath(runID))
	if errors.Is(err, os.ErrNotExist) {
		return []string{}, nil
	}
	if err != nil {
		return nil, err
	}
	lines := strings.Split(strings.TrimRight(string(raw), "\n"), "\n")
	if len(lines) > last {
		lines = lines[len(lines)-last:]
	}
	return lines, nil
}

func (s *Store) runState(runID string) (string, error) {
	var st string
	err := s.db.QueryRow("SELECT state FROM runs WHERE id=?", runID).Scan(&st)
	if errors.Is(err, sql.ErrNoRows) {
		return "", notFound("run", runID)
	}
	return st, err
}

// CancelRun asks the space to stop a run at its next report.
func (s *Store) CancelRun(runID string) error {
	return s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		res, err := tx.Exec("UPDATE runs SET cancel=1 WHERE id=? AND state IN ('queued','running')", runID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			return fail(409, "STATE", "run %s is not queued or running", runID)
		}
		_, err = tx.Exec("UPDATE runs SET state='canceled', ended=? WHERE id=? AND state='queued'", s.now(), runID)
		return err
	})
}

// ---------- finishing ----------

// FinishRun records a space's result and moves the task on.
// Interim (M1): a successful dev run moves the task to verifying; M2's flow dispatches the verify run.
func (s *Store) FinishRun(spaceID, runID string, r RunResult) error {
	return s.write([]string{TopicTasks, TopicMessages, TopicBots, TopicSpaces, TopicInbox}, func(tx *sql.Tx) error {
		state, err := s.ownRun(tx, spaceID, runID)
		if err != nil {
			return err
		}
		if state != "running" {
			return nil // already given up on (lost or canceled); ignore the late report
		}
		now := s.now()
		var taskID, botID, projectID, spaceName, botName, engine string
		var started int64
		tx.QueryRow("SELECT r.task_id, r.bot_id, r.started, r.engine, t.project_id FROM runs r JOIN tasks t ON t.id=r.task_id WHERE r.id=?", runID).Scan(&taskID, &botID, &started, &engine, &projectID)
		tx.QueryRow("SELECT name FROM spaces WHERE id=?", spaceID).Scan(&spaceName)
		tx.QueryRow("SELECT name FROM bots WHERE id=?", botID).Scan(&botName)
		minutes := int((now - started + 59_999) / 60_000)
		outcome := map[string]string{"succeeded": "succeeded", "failed": "failed", "quota": "suspended"}[r.Outcome]
		if outcome == "" {
			return fail(400, "INVALID", "outcome must be succeeded, failed or quota")
		}
		summary := truncate(r.Summary, 300)
		if _, err := tx.Exec("UPDATE runs SET state=?, ended=?, minutes=?, summary=?, result=?, cost=? WHERE id=?", outcome, now, minutes, summary, encodeJSON(r), r.CostUSD, runID); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE bots SET status='idle', activity='', last_seen=?, cost_today=cost_today+? WHERE id=?", now, r.CostUSD, botID); err != nil {
			return err
		}
		group := "group:" + projectID
		switch outcome {
		case "succeeded":
			tx.Exec("UPDATE tasks SET state='verifying', summary=?, updated=? WHERE id=?", summary, now, taskID)
			headline := fmt.Sprintf("已提交 %d 个文件", r.FilesChanged)
			if r.Commits == 0 {
				headline = "没有改动可提交"
			}
			detail := summary
			if r.HeadSHA != "" {
				detail = fmt.Sprintf("%s · %s · %d 分钟", summary, shortSHA(r.HeadSHA), minutes)
			}
			_, err = insertMessage(tx, now, group, "bot:"+botID, "result", map[string]any{"taskId": taskID, "phase": "result", "outcome": "info", "headline": headline, "detail": detail})
		case "failed":
			tx.Exec("UPDATE tasks SET parked_reason=?, updated=? WHERE id=?", "上次开发没完成："+truncate(summary, 60), now, taskID)
			_, err = insertMessage(tx, now, group, "bot:"+botID, "result", map[string]any{"taskId": taskID, "phase": "result", "outcome": "fail", "headline": "开发没完成", "detail": summary})
		case "suspended":
			until := r.ResetAt
			if until == 0 {
				until = s.Now().Add(time.Hour).UnixMilli() // unknown reset: probe again in an hour (design §10)
			}
			tx.Exec("UPDATE engine_accounts SET state='limited', limited_until=? WHERE space_id=? AND engine=?", until, spaceID, engine)
			reason := fmt.Sprintf("%s 额度用尽，%s 后自动续跑", engine, s.clock(until))
			tx.Exec("UPDATE tasks SET state='parked', parked_reason=?, updated=? WHERE id=?", reason, now, taskID)
			tx.Exec("UPDATE bots SET status='stuck', activity=? WHERE id=?", truncate(reason, 40), botID)
			_, err = insertMessage(tx, now, group, "system", "event", map[string]any{"text": fmt.Sprintf("%s 挂起：%s 上 %s", taskID, spaceName, reason)})
		}
		return err
	})
}

func shortSHA(sha string) string {
	if len(sha) > 7 {
		return sha[:7]
	}
	return sha
}

// ---------- liveness ----------

// Sweep is the control plane's clock tick: spaces that went quiet go offline, silent runs are lost and
// requeued (up to MaxAttempts), engine accounts whose reset time passed become usable, and runs suspended
// on quota go back to the queue. Every state therefore has an automatic way out (design §3.3).
func (s *Store) Sweep() error {
	return s.write([]string{TopicSpaces, TopicTasks, TopicMessages, TopicBots, TopicInbox}, func(tx *sql.Tx) error {
		now := s.now()
		if _, err := tx.Exec("UPDATE spaces SET state='offline' WHERE state='online' AND last_seen < ?", now-SpaceOfflineAfter.Milliseconds()); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE engine_accounts SET state='ok', limited_until=0 WHERE state='limited' AND limited_until <= ?", now); err != nil {
			return err
		}
		// Lost runs.
		rows, err := tx.Query(`SELECT r.id, r.task_id, r.bot_id, r.attempt, t.project_id FROM runs r JOIN tasks t ON t.id=r.task_id
			WHERE r.state='running' AND r.heartbeat < ?`, now-RunLostAfter.Milliseconds())
		if err != nil {
			return err
		}
		type lost struct {
			id, task, bot, project string
			attempt                int
		}
		var ls []lost
		for rows.Next() {
			var l lost
			if err := rows.Scan(&l.id, &l.task, &l.bot, &l.attempt, &l.project); err != nil {
				rows.Close()
				return err
			}
			ls = append(ls, l)
		}
		rows.Close()
		for _, l := range ls {
			tx.Exec("UPDATE runs SET state='lost', ended=?, summary='失联' WHERE id=?", now, l.id)
			tx.Exec("UPDATE bots SET status='idle', activity='' WHERE id=?", l.bot)
			text := fmt.Sprintf("%s 的运行失联", l.task)
			if l.attempt < MaxAttempts {
				id, err := nextID(tx, "run", "R-")
				if err != nil {
					return err
				}
				var kind, engine string
				tx.QueryRow("SELECT kind, engine FROM runs WHERE id=?", l.id).Scan(&kind, &engine)
				tx.Exec("INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,attempt,summary) VALUES(?,?,?,?,'',?,'queued',0,?,?,'排队中')", id, l.task, kind, l.bot, engine, now, l.attempt+1)
				text += fmt.Sprintf("，已重新排队（第 %d 次）", l.attempt+1)
			} else {
				tx.Exec("UPDATE tasks SET state='parked', parked_reason=?, updated=? WHERE id=?", fmt.Sprintf("连续失联 %d 次，等你决定", MaxAttempts), now, l.task)
				text += fmt.Sprintf("，已连续 %d 次，停下来等你决定", MaxAttempts)
			}
			if _, err := insertMessage(tx, now, "group:"+l.project, "system", "event", map[string]any{"text": text}); err != nil {
				return err
			}
		}
		// Quota came back: suspended runs whose engine is usable again on some space go back to the queue.
		rows, err = tx.Query(`SELECT r.id, r.task_id, r.bot_id, r.kind, r.engine, r.attempt, t.project_id FROM runs r JOIN tasks t ON t.id=r.task_id
			WHERE r.state='suspended' AND t.state='parked'
			AND EXISTS (SELECT 1 FROM engine_accounts e WHERE e.engine=r.engine AND e.state='ok')`)
		if err != nil {
			return err
		}
		type sus struct {
			id, task, bot, kind, engine, project string
			attempt                              int
		}
		var ss []sus
		for rows.Next() {
			var x sus
			if err := rows.Scan(&x.id, &x.task, &x.bot, &x.kind, &x.engine, &x.attempt, &x.project); err != nil {
				rows.Close()
				return err
			}
			ss = append(ss, x)
		}
		rows.Close()
		for _, x := range ss {
			tx.Exec("UPDATE runs SET state='failed', summary='额度用尽，已由新的运行接续' WHERE id=?", x.id)
			id, err := nextID(tx, "run", "R-")
			if err != nil {
				return err
			}
			tx.Exec("INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,attempt,summary) VALUES(?,?,?,?,'',?,'queued',0,?,?,'排队中')", id, x.task, x.kind, x.bot, x.engine, now, x.attempt)
			tx.Exec("UPDATE tasks SET state='ready', parked_reason='', updated=? WHERE id=?", now, x.task)
			tx.Exec("UPDATE bots SET status='idle', activity='' WHERE id=?", x.bot)
			if _, err := insertMessage(tx, now, "group:"+x.project, "system", "event", map[string]any{"text": x.task + " 额度已恢复，重新排队续跑"}); err != nil {
				return err
			}
		}
		return nil
	})
}

// RunSpecOf returns the spec a run was started with (for the run detail view).
func (s *Store) RunSpecOf(runID string) (json.RawMessage, error) {
	var spec string
	err := s.db.QueryRow("SELECT spec FROM runs WHERE id=?", runID).Scan(&spec)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("run", runID)
	}
	return json.RawMessage(spec), err
}

// AddBot adds a bot to a project's team. engineKey is the adapter a space runs (claude, codex, script, …).
func (s *Store) AddBot(projectID, role, name, engineKey string) (*model.Bot, error) {
	if !contains([]string{"design", "dev", "verify"}, role) {
		return nil, fail(400, "INVALID", "role must be design, dev or verify")
	}
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 16 {
		return nil, fail(400, "INVALID", "name must be 1 to 16 characters")
	}
	label := engineLabel(engineKey)
	if label == engineKey {
		return nil, fail(400, "INVALID", "unknown engine %s", engineKey)
	}
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	var id string
	err := s.write([]string{TopicBots}, func(tx *sql.Tx) error {
		var err error
		for i := 1; ; i++ {
			id = fmt.Sprintf("%s-%s-%d", projectID, role, i)
			var n int
			tx.QueryRow("SELECT COUNT(*) FROM bots WHERE id=?", id).Scan(&n)
			if n == 0 {
				break
			}
		}
		var pos int
		tx.QueryRow("SELECT COALESCE(MAX(position),0)+1 FROM bots WHERE project_id=?", projectID).Scan(&pos)
		seed := int(s.now() % 100000)
		_, err = tx.Exec("INSERT INTO bots("+botCols+",position) VALUES(?,?,?,?,?,'','','idle','','',0,0,1,?,?,?)",
			id, projectID, role, name, label, encodeJSON(model.Avatar{Seed: seed, Shape: "round"}), engineKey, pos)
		return err
	})
	if err != nil {
		return nil, err
	}
	return s.Bot(id)
}
