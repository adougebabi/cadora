package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"slices"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"cadora/internal/engine"
	"cadora/internal/model"
)

// ---------- engines defined in the app ----------

const enginesKey = "engines"

func customEnginesTx(q interface {
	QueryRow(string, ...any) *sql.Row
}) []engine.CustomDef {
	var raw string
	if err := q.QueryRow(`SELECT value FROM config WHERE key = ?`, enginesKey).Scan(&raw); err != nil {
		return nil
	}
	var out []engine.CustomDef
	json.Unmarshal([]byte(raw), &out)
	return out
}

func customEngineTx(tx *sql.Tx, key string) (engine.CustomDef, bool) {
	for _, d := range customEnginesTx(tx) {
		if d.Key == key {
			return d, true
		}
	}
	return engine.CustomDef{}, false
}

func (s *Store) customEngine(key string) (engine.CustomDef, bool) {
	for _, d := range s.CustomEngines() {
		if d.Key == key {
			return d, true
		}
	}
	return engine.CustomDef{}, false
}

// knownEngine: a built-in engine, one defined in Settings, or a plugin engine some space reports.
func (s *Store) knownEngine(key string) bool {
	if key == "" {
		return false
	}
	if engineLabel(key) != key {
		return true
	}
	if _, ok := s.customEngine(key); ok {
		return true
	}
	var n int
	s.db.QueryRow("SELECT COUNT(*) FROM engine_accounts WHERE engine=?", key).Scan(&n)
	return n > 0
}

// CustomEngines lists the engines defined in the app, by key.
func (s *Store) CustomEngines() []engine.CustomDef {
	out := customEnginesTx(s.db)
	if out == nil {
		out = []engine.CustomDef{}
	}
	return out
}

// SaveCustomEngine adds or replaces an engine defined in the app. Spaces pick it up at their next hello.
func (s *Store) SaveCustomEngine(d engine.CustomDef) (engine.CustomDef, error) {
	if err := d.Check(); err != nil {
		return d, fail(400, "INVALID", "%v", err)
	}
	return d, s.write([]string{TopicSpaces}, func(tx *sql.Tx) error {
		list := customEnginesTx(tx)
		replaced := false
		for i := range list {
			if list[i].Key == d.Key {
				list[i], replaced = d, true
			}
		}
		if !replaced {
			if len(list) >= 20 {
				return fail(400, "INVALID", "at most 20 custom engines")
			}
			list = append(list, d)
		}
		_, err := tx.Exec(`INSERT INTO config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, enginesKey, encodeJSON(list))
		return err
	})
}

// DeleteCustomEngine removes an engine defined in the app; bots still using it must be switched first.
func (s *Store) DeleteCustomEngine(key string) error {
	return s.write([]string{TopicSpaces}, func(tx *sql.Tx) error {
		var names []string
		rows, err := tx.Query("SELECT name FROM bots WHERE deleted=0 AND (engine_key=? OR fallback_engine=?)", key, key)
		if err != nil {
			return err
		}
		for rows.Next() {
			var n string
			rows.Scan(&n)
			names = append(names, n)
		}
		rows.Close()
		if len(names) > 0 {
			return fail(409, "IN_USE", "these bots still use %s: %s", key, strings.Join(names, ", "))
		}
		list := customEnginesTx(tx)
		out := []engine.CustomDef{}
		for _, d := range list {
			if d.Key != key {
				out = append(out, d)
			}
		}
		if len(out) == len(list) {
			return notFound("engine", key)
		}
		if _, err := tx.Exec("DELETE FROM engine_accounts WHERE engine=?", key); err != nil {
			return err
		}
		_, err = tx.Exec(`UPDATE config SET value=? WHERE key=?`, encodeJSON(out), enginesKey)
		return err
	})
}

// EngineChoice is an engine a bot can use, with the spaces that can run it now.
type EngineChoice struct {
	Key     string              `json:"key"`
	Label   string              `json:"label"`
	Builtin bool                `json:"builtin"`
	Custom  *engine.CustomDef   `json:"custom,omitempty"`
	Spaces  []EngineChoiceSpace `json:"spaces"`
	API     *EngineAPIView      `json:"api,omitempty"`
	// Instance: an API engine instance offered as an engine of its own ("api:<id>", T-266).
	Instance *APIInstanceView `json:"instance,omitempty"`
	// Efforts and Models are what a bot's tier table offers for this engine (engine.Info); an engine
	// defined in the app takes any effort ({effort}), so it lists none and the field is free text.
	Efforts []string `json:"efforts,omitempty"`
	Models  []string `json:"models,omitempty"`
}

type EngineChoiceSpace struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	State string `json:"state"` // ok, limited, missing
}

// Engines lists built-in engines, engines defined in the app and plugin engines some space reports.
func (s *Store) Engines() ([]EngineChoice, error) {
	out := []EngineChoice{}
	index := map[string]int{}
	add := func(c EngineChoice) {
		c.Spaces = []EngineChoiceSpace{}
		index[c.Key] = len(out)
		out = append(out, c)
	}
	// The four built-in engines, on an equal footing: Claude Code, Codex, Antigravity and the API engine.
	for _, k := range engine.ListedBuiltins {
		c := EngineChoice{Key: k, Label: engineLabel(k), Builtin: true}
		if info, ok := engine.EngineInfo(k); ok {
			c.Efforts, c.Models = info.Efforts, info.Models
		}
		if k == engine.APIEngineKey {
			c.API = apiEngineView(s.db)
		}
		add(c)
		if k == engine.APIEngineKey {
			// T-266: the API engine is also listed by instance, so a bot (or a task) can pick one. A
			// switched-off instance is listed too, marked by Instance.Enabled, so a bot already on it shows it.
			for _, r := range apiInstanceRows(s.db) {
				v := r.view()
				add(EngineChoice{Key: v.Key, Label: engine.APIEngineLabel + " · " + v.Name, Builtin: true, Instance: &v})
			}
		}
	}
	for _, d := range s.CustomEngines() {
		d := d
		add(EngineChoice{Key: d.Key, Label: d.Key, Custom: &d})
	}
	instances := apiInstanceRows(s.db) // read before the accounts: one connection, no nested query
	rows, err := s.db.Query("SELECT e.engine, e.state, s.id, s.name FROM engine_accounts e JOIN spaces s ON s.id=e.space_id ORDER BY s.name")
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	labelKey := map[string]string{}
	for _, k := range engine.BuiltinKeys {
		labelKey[engineLabel(k)] = k
	}
	for _, r := range instances {
		labelKey[apiInstanceLabel(r.id)] = APIInstanceKey(r.id)
	}

	for rows.Next() {
		var label, state, id, name string
		if err := rows.Scan(&label, &state, &id, &name); err != nil {
			return nil, err
		}
		key := label
		if k, ok := labelKey[label]; ok {
			key = k
		}
		i, ok := index[key]
		if !ok {
			add(EngineChoice{Key: key, Label: label}) // a plugin engine
			i = index[key]
		}
		out[i].Spaces = append(out[i].Spaces, EngineChoiceSpace{ID: id, Name: name, State: state})
	}
	return out, rows.Err()
}

// ---------- access checks ----------

// CheckWant asks a space to check that it can work on a project.
type CheckWant struct {
	ProjectID string `json:"projectId"`
	Repo      string `json:"repo"`
	Target    string `json:"target"`
	// GH: changes merge through pull requests, so the GitHub CLI must be installed and logged in.
	GH bool `json:"gh"`
}

// CheckItem is one thing a space checked.
type CheckItem struct {
	Key    string `json:"key"` // read, target, push, gh, skeleton, ...
	OK     bool   `json:"ok"`
	Detail string `json:"detail,omitempty"`
	// Advisory items say what went wrong without failing the check (the .cadora skeleton could not be made).
	Advisory bool `json:"advisory,omitempty"`
}

// ProjectCheck is what one space found for a project.
type ProjectCheck struct {
	SpaceID    string      `json:"spaceId"`
	SpaceName  string      `json:"spaceName"`
	SpaceState string      `json:"spaceState"`
	Pending    bool        `json:"pending"` // asked for and still within the timeout
	At         int64       `json:"at"`
	Items      []CheckItem `json:"items"`
	// WaitedMs and TimeoutMs say how far a pending check is (durations: the reader's clock may differ).
	WaitedMs  int64 `json:"waitedMs"`
	TimeoutMs int64 `json:"timeoutMs"`
	// Failure: the space gave no answer. A late answer still replaces it.
	Failure *CheckFailure `json:"failure,omitempty"`
}

// CheckRefresh is how often a space checks again by itself, CheckFailedRefresh how often while something
// failed; CheckRetry is how long it may take to answer.
var (
	CheckRefresh       = 6 * time.Hour
	CheckFailedRefresh = 10 * time.Minute
	CheckRetry         = 2 * time.Minute
)

// projectSpaces are the spaces that do a project's work: development spaces (or the assigned ones) and
// verification spaces.
func projectSpaces(tx interface {
	Query(string, ...any) (*sql.Rows, error)
}, projectID string, st model.ProjectSettings) []string {
	ids := append([]string{}, st.DevSpaces...)
	if len(ids) == 0 {
		rows, err := tx.Query("SELECT space_id FROM space_assignments WHERE project_id=? ORDER BY space_id", projectID)
		if err == nil {
			for rows.Next() {
				var id string
				rows.Scan(&id)
				ids = append(ids, id)
			}
			rows.Close()
		}
	}
	for _, id := range st.VerifySpaces {
		if !contains(ids, id) {
			ids = append(ids, id)
		}
	}
	return ids
}

// checkWants lists the projects a space should check now, and notes that it was asked.
func checkWants(tx *sql.Tx, spaceID string, now int64) []CheckWant {
	rows, err := tx.Query("SELECT id, repo, target_branch, settings FROM projects WHERE repo<>''")
	if err != nil {
		return nil
	}
	type proj struct {
		w  CheckWant
		st model.ProjectSettings
	}
	var all []proj
	for rows.Next() {
		var p proj
		var settings string
		rows.Scan(&p.w.ProjectID, &p.w.Repo, &p.w.Target, &settings)
		decodeJSON(settings, &p.st)
		p.w.GH = p.st.MergeMode == "pr"
		all = append(all, p)
	}
	rows.Close()
	out := []CheckWant{}
	for _, p := range all {
		if !contains(projectSpaces(tx, p.w.ProjectID, p.st), spaceID) {
			continue
		}
		var at, asked int64
		stale := 1
		var raw string
		tx.QueryRow("SELECT at, stale, asked, result FROM project_checks WHERE project_id=? AND space_id=?", p.w.ProjectID, spaceID).Scan(&at, &stale, &asked, &raw)
		refresh := CheckRefresh
		var items []CheckItem
		decodeJSON(raw, &items)
		if slices.ContainsFunc(items, func(it CheckItem) bool { return !it.OK && !it.Advisory }) {
			refresh = CheckFailedRefresh
		}
		due := stale == 1 || at == 0 || now-at > refresh.Milliseconds()
		if !due || now-asked < CheckRetry.Milliseconds() {
			continue
		}
		tx.Exec(`INSERT INTO project_checks(project_id, space_id, asked, requested) VALUES(?,?,?,?)
			ON CONFLICT(project_id, space_id) DO UPDATE SET asked=excluded.asked`, p.w.ProjectID, spaceID, now, now)
		out = append(out, p.w)
	}
	return out
}

// SaveCheck records what a space found for a project, the repository's branches it saw and what it saw in
// the repository. branches nil (the space did not list them, e.g. an older version) keeps the last list;
// facts may be nil too: older spaces do not send them.
func (s *Store) SaveCheck(spaceID, projectID string, items []CheckItem, branches []string, facts *RepoFacts) error {
	if len(items) > 12 {
		return fail(400, "INVALID", "too many check items")
	}
	if len(branches) > 1000 {
		branches = branches[:1000]
	}
	rawFacts := ""
	if facts != nil {
		facts.trim()
		rawFacts = encodeJSON(facts)
	}
	for i := range items {
		if utf8.RuneCountInString(items[i].Detail) > 500 {
			items[i].Detail = string([]rune(items[i].Detail)[:500]) + "…"
		}
	}
	return s.write([]string{TopicProjects}, func(tx *sql.Tx) error {
		if err := s.touchSpace(tx, spaceID); err != nil {
			return err
		}
		var raw string
		var before []CheckItem
		if tx.QueryRow("SELECT result FROM project_checks WHERE project_id=? AND space_id=?", projectID, spaceID).Scan(&raw) == nil {
			decodeJSON(raw, &before)
		}
		if err := envCheckNotice(tx, s.now(), projectID, spaceID, before, items); err != nil {
			return err
		}
		now := s.now()
		var list, branchesAt any // NULL keeps the last successful branch report.
		if branches != nil {
			list = encodeJSON(branches)
			branchesAt = now
		}
		_, err := tx.Exec(`INSERT INTO project_checks(project_id, space_id, result, facts, at, stale, asked, branches, branches_at)
			VALUES(?,?,?,?,?,0,0,COALESCE(?,'[]'),COALESCE(?,0))
			ON CONFLICT(project_id, space_id) DO UPDATE SET result=excluded.result, facts=excluded.facts, at=excluded.at, stale=0, asked=0,
			branches=COALESCE(?, project_checks.branches), branches_at=COALESCE(?, project_checks.branches_at)`,
			projectID, spaceID, encodeJSON(items), rawFacts, now, list, branchesAt, list, branchesAt)
		if err != nil && strings.Contains(err.Error(), "FOREIGN KEY") {
			return notFound("project", projectID)
		}
		return err
	})
}

// ProjectChecks shows, for every space that works on a project, whether it can.
func (s *Store) ProjectChecks(projectID string) ([]ProjectCheck, error) {
	p, err := s.Project(projectID)
	if err != nil {
		return nil, err
	}
	now := s.now()
	out := []ProjectCheck{}
	for _, id := range projectSpaces(s.db, projectID, p.Settings) {
		c := ProjectCheck{SpaceID: id, SpaceName: id, SpaceState: "removed", Pending: true, Items: []CheckItem{}, TimeoutMs: s.checkTimeout().Milliseconds()}
		var version, raw string
		s.db.QueryRow("SELECT name, state, version FROM spaces WHERE id=?", id).Scan(&c.SpaceName, &c.SpaceState, &version)
		stale := 1
		requested, asked := now, int64(0)
		if err := s.db.QueryRow("SELECT result, at, stale, requested, asked FROM project_checks WHERE project_id=? AND space_id=?", projectID, id).
			Scan(&raw, &c.At, &stale, &requested, &asked); err == nil {
			decodeJSON(raw, &c.Items)
			c.Pending = stale == 1 || c.At == 0
		} else if !errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		if c.Pending {
			c.WaitedMs = max(0, now-requested)
			c.Failure = checkFailure(c, version, asked > 0)
		}
		if c.Failure != nil {
			// The items are from before this request: they answer nothing now.
			c.Pending, c.Items = false, []CheckItem{}
		}
		if c.Items == nil {
			c.Items = []CheckItem{}
		}
		out = append(out, c)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].SpaceName < out[j].SpaceName })
	return out, nil
}

// ---------- spaces ----------

// UnassignSpace stops a space from working on a project.
func (s *Store) UnassignSpace(projectID, spaceID string) error {
	return s.write([]string{TopicSpaces, TopicProjects}, func(tx *sql.Tx) error {
		if _, err := tx.Exec("DELETE FROM space_assignments WHERE project_id=? AND space_id=?", projectID, spaceID); err != nil {
			return err
		}
		return dropSpaceFromSettings(tx, spaceID, projectID)
	})
}

// dropSpaceFromSettings removes a space from projects' development and verification lists (one project, or
// all when projectID is "").
func dropSpaceFromSettings(tx *sql.Tx, spaceID, projectID string) error {
	rows, err := tx.Query("SELECT id, settings FROM projects WHERE ?='' OR id=?", projectID, projectID)
	if err != nil {
		return err
	}
	type row struct{ id, settings string }
	var all []row
	for rows.Next() {
		var r row
		rows.Scan(&r.id, &r.settings)
		all = append(all, r)
	}
	rows.Close()
	for _, r := range all {
		var st model.ProjectSettings
		decodeJSON(r.settings, &st)
		if !contains(st.DevSpaces, spaceID) && !contains(st.VerifySpaces, spaceID) {
			continue
		}
		st.DevSpaces, st.VerifySpaces = without(st.DevSpaces, spaceID), without(st.VerifySpaces, spaceID)
		if _, err := tx.Exec("UPDATE projects SET settings=? WHERE id=?", encodeJSON(st), r.id); err != nil {
			return err
		}
	}
	return nil
}

func without(list []string, v string) []string {
	out := []string{}
	for _, x := range list {
		if x != v {
			out = append(out, x)
		}
	}
	return out
}

// DeleteSpace removes a space: its token stops working, its running runs are treated as lost (and queued
// again on another space by the next sweep), and projects stop counting on it.
func (s *Store) DeleteSpace(id string) error {
	err := s.write([]string{TopicSpaces, TopicProjects, TopicBots, TopicTasks}, func(tx *sql.Tx) error {
		var n int
		tx.QueryRow("SELECT COUNT(*) FROM spaces WHERE id=?", id).Scan(&n)
		if n == 0 {
			return notFound("space", id)
		}
		if _, err := tx.Exec("UPDATE runs SET heartbeat=0 WHERE space_id=? AND state='running'", id); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE bots SET space_id='' WHERE space_id=?", id); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE bots SET engine_space_id='' WHERE engine_space_id=?", id); err != nil {
			return err
		}
		if err := dropSpaceFromSettings(tx, id, ""); err != nil {
			return err
		}
		_, err := tx.Exec("DELETE FROM spaces WHERE id=?", id)
		return err
	})
	if err != nil {
		return err
	}
	return s.Sweep()
}

// MaxSlotsAny is the most slots any space may have.
const MaxSlotsAny = 16

// SlotLimits: at most one slot per CPU core (and 16); recommended half the cores or one per 4 GB of memory,
// whichever is fewer — a run is an agent plus builds, tests and sometimes a browser. At least 1.
func SlotLimits(d Detected) (maxSlots, recommended int) {
	maxSlots = MaxSlotsAny
	if d.CPUs > 0 {
		maxSlots = min(d.CPUs, MaxSlotsAny)
	}
	recommended = maxSlots
	if d.CPUs > 0 {
		recommended = d.CPUs / 2
	}
	if d.MemoryM > 0 {
		recommended = min(recommended, int(d.MemoryM/4096))
	}
	return maxSlots, max(1, min(recommended, maxSlots))
}

// SetHeavyRuns changes how many heavy steps (verifications, preview builds) a space runs at once; 0 restores
// its default. The space hears it at its next hello.
func (s *Store) SetHeavyRuns(spaceID string, n int) (*model.Space, error) {
	var slots int
	err := s.db.QueryRow("SELECT slots FROM spaces WHERE id=?", spaceID).Scan(&slots)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("space", spaceID)
	}
	if err != nil {
		return nil, err
	}
	if n < 0 || n > max(slots, 1) {
		return nil, fail(400, "HEAVY_RUNS", "同时验收数可以是 1 到 %d（不超过槽位数），0 表示用默认值", max(slots, 1))
	}
	if err := s.write([]string{TopicSpaces}, func(tx *sql.Tx) error {
		_, err := tx.Exec("UPDATE spaces SET heavy_runs=? WHERE id=?", n, spaceID)
		return err
	}); err != nil {
		return nil, err
	}
	return s.spaceByID(spaceID)
}

func (s *Store) spaceByID(spaceID string) (*model.Space, error) {
	list, err := s.Spaces()
	if err != nil {
		return nil, err
	}
	for i := range list {
		if list[i].ID == spaceID {
			return &list[i], nil
		}
	}
	return nil, notFound("space", spaceID)
}

// SetSlots changes how many runs a space takes at once. The space hears it at its next hello.
func (s *Store) SetSlots(spaceID string, slots int) (*model.Space, error) {
	var detected string
	err := s.db.QueryRow("SELECT detected FROM spaces WHERE id=?", spaceID).Scan(&detected)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("space", spaceID)
	}
	if err != nil {
		return nil, err
	}
	var det Detected
	decodeJSON(detected, &det)
	maxSlots, _ := SlotLimits(det)
	if slots < 1 || slots > maxSlots {
		if det.CPUs > 0 && slots > det.CPUs {
			return nil, fail(400, "SLOTS", "slots can be 1 to %d: this space has %d CPU cores", maxSlots, det.CPUs)
		}
		return nil, fail(400, "SLOTS", "slots can be 1 to %d", maxSlots)
	}
	if err := s.write([]string{TopicSpaces}, func(tx *sql.Tx) error {
		_, err := tx.Exec("UPDATE spaces SET slots=? WHERE id=?", slots, spaceID)
		return err
	}); err != nil {
		return nil, err
	}
	list, err := s.Spaces()
	if err != nil {
		return nil, err
	}
	for i := range list {
		if list[i].ID == spaceID {
			return &list[i], nil
		}
	}
	return nil, notFound("space", spaceID)
}
