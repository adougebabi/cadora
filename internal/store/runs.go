package store

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"cadora/internal/brand"
	"cadora/internal/engine"
	"cadora/internal/flow"
	"cadora/internal/knowledge"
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
	RunID      string `json:"runId"`
	Kind       string `json:"kind"`
	DesignMode string `json:"designMode,omitempty"` // design runs: "code" or "prototype" (empty = prototype)
	// DeliveredSHA is the commit of the task's latest recorded code-mode design ("" when none was recorded).
	DeliveredSHA string     `json:"deliveredSha,omitempty"`
	TaskID       string     `json:"taskId"`
	ProjectID    string     `json:"projectId"`
	Attempt      int        `json:"attempt"`
	Repo         RepoSpec   `json:"repo"`
	Engine       EngineSpec `json:"engine"`
	Brief        string     `json:"brief"`
	Title        string     `json:"title"`
	// Keep (verify runs) is the criteria that must leave a regression test (see space/regression.go).
	Keep []model.Criterion `json:"keep,omitempty"`
	// Knowledge is which knowledge files the brief carried (server-side record for the rule checkup).
	Knowledge *KnowledgeUse `json:"knowledge,omitempty"`
	// Packs (verify runs) are the stack packs the project uses: verification runs the checks of their rules
	// too (space/rulechecks.go).
	Packs []knowledge.PackUse `json:"packs,omitempty"`
	Merge MergeSpec           `json:"merge"`
	// Checks are the task's own checks (verify runs); the project recipe is read from the target branch.
	Checks []model.Check `json:"checks,omitempty"`
	// Criteria (verify runs) are the acceptance criteria, for the AI verify bot to judge with
	// the engine (read-only, Brief says how). Empty: the verify run only runs checks.
	Criteria []model.Criterion `json:"criteria,omitempty"`
	// Usecase: the use case to write, run or both (usecase.go).
	Usecase *UsecaseSpec `json:"usecase,omitempty"`
	// CodeProof (verify runs): a criterion may pass on code the bot read. Only when a use case proves the
	// behaviour, or PM said the task changes none.
	CodeProof bool `json:"codeProof,omitempty"`
	// Services (investigate runs) asks the space to start the recipe's services first (journey.go).
	Services      bool   `json:"services,omitempty"`
	VisualContext string `json:"visualContext,omitempty"`
	// Files are artifacts the space downloads into the run directory first (e.g. the approved prototype).
	// The brief refers to them as {{file:<path>}}; the space replaces that with the local path.
	Files []RunFile `json:"files,omitempty"`
	// Writes are knowledge files a knowledge run commits (path → content).
	Writes map[string]string `json:"writes,omitempty"`
	// PlanAnswerThrough fixes which stored answers this run received, even if more arrive while it runs.
	PlanAnswerThrough int64 `json:"planAnswerThrough,omitempty"`
}

type RunFile struct {
	InputImage bool   `json:"inputImage,omitempty"` // also attach to the engine’s user turn
	ArtifactID string `json:"artifactId"`
	Path       string `json:"path"`
}

// MergeSpec says how an integrate run lands the task branch: "direct" pushes to the target branch,
// "pr" opens and merges a pull request with the gh CLI on the space.
type MergeSpec struct {
	Mode string `json:"mode"`
}

type RepoSpec struct {
	URL         string `json:"url"`
	Target      string `json:"target"`                // branch the task starts from (by default) and later merges into
	Branch      string `json:"branch"`                // the task's own branch
	StartBranch string `json:"startBranch,omitempty"` // approved design branch to merge into a new task
}

type EngineSpec struct {
	// Effort is the thinking effort for this run, from the bot's tier table (model.Bot.Tiers); "" = default.
	Effort string `json:"effort,omitempty"`
	// SessionID asks the space to continue this earlier engine session (a dev rework on the same engine)
	// with ResumePrompt — only the failure report — instead of the full Brief. SessionRun is the run that
	// session belongs to: the space resumes only when this run takes over that run's working directory
	// (the same judgement as directory reuse), and otherwise falls back to a fresh session with the Brief.
	SessionID    string `json:"sessionId,omitempty"`
	SessionRun   string `json:"sessionRun,omitempty"`
	ResumePrompt string `json:"resumePrompt,omitempty"`
	// SessionCost is the session's cumulative cost at the end of SessionRun (see engine.Invocation).
	SessionCost float64           `json:"sessionCost,omitempty"`
	Key         string            `json:"key"`
	Custom      *engine.CustomDef `json:"custom,omitempty"` // an engine defined in the app (any CLI)
	// API: settings for the standalone API engine. The key is filled in only in the
	// spec handed to the space; the copy kept with the run has it removed (see redactSpec).
	API *engine.APIConfig `json:"api,omitempty"`
	// APIInstance: the API engine instance this run uses (T-266), kept with the run record.
	APIInstance *APIInstanceRef `json:"apiInstance,omitempty"`
	Model       string          `json:"model,omitempty"`
	Command     string          `json:"command,omitempty"` // script engine only
	MaxMinutes  int             `json:"maxMinutes"`
	MaxTurns    int             `json:"maxTurns,omitempty"`
	// ReadOnly: an investigation run (engine.Invocation.ReadOnly).
	ReadOnly bool `json:"readOnly,omitempty"`
}

// Detected is what a space reports about itself.
type Detected struct {
	Resources *model.SpaceResources `json:"resources,omitempty"`
	OS        string                `json:"os"`
	Arch      string                `json:"arch"`
	CPUs      int                   `json:"cpus"`
	MemoryM   int64                 `json:"memoryMB"`
	Docker    bool                  `json:"docker"`
	Browser   bool                  `json:"browser"`
	// BrowserError: the space really opened its browser and that failed ("" when it worked, or was not tried yet).
	BrowserError string   `json:"browserError,omitempty"`
	BrowserTried bool     `json:"browserTried,omitempty"`
	Engines      []string `json:"engines"` // engine keys whose CLI is installed
	// DiskFreeBytes is the available space on the data directory's filesystem.
	DiskFreeBytes *int64 `json:"diskFreeBytes,omitempty"`
	// Disk used by run worktrees (<data>/space/work) and repository caches (<data>/space/repos), in bytes.
	WorkBytes int64 `json:"workBytes,omitempty"`
	RepoBytes int64 `json:"repoBytes,omitempty"`
	// Features this space's program supports (FeatureAutoUpdate, FeatureDesignCode). Older spaces send
	// none, so the control plane does not hand them work they would run the old way.
	Features []string `json:"features,omitempty"`
	// AutoUpdate: the space updates itself when the control plane offers a new version (not turned off).
	AutoUpdate bool `json:"autoUpdate,omitempty"`
	// Updating is the version it will update to once its runs finish; UpdateError why the last try failed.
	Updating    string `json:"updating,omitempty"`
	UpdateError string `json:"updateError,omitempty"`
	// Revision is the space's SpaceRevision (0: a program from before revisions).
	Revision int `json:"revision,omitempty"`
	// Build identifies the space side of the space's program (spacebuild.ID); "" before builds had one.
	Build string `json:"build,omitempty"`
}

// SpaceRevision is frozen: do not bump it. Spaces are now compared by Build, which follows the source by
// itself. Programs from before Build accept an offer only with a revision above their own (13 at most), so
// offers keep carrying this one.
const SpaceRevision = 14

// Space program features, reported in Detected.Features.
const (
	FeatureAutoUpdate  = "auto-update" // updates itself from HelloReply.Update
	FeatureDesignCode  = "design-code" // runs code-mode design on the task branch (RunSpec.DesignMode)
	FeatureResolve     = "resolve"     // runs the merge queue's conflict resolution (resolve runs) and settles mechanical conflicts by script
	FeatureSync        = "sync"        // reports target branch heads and runs syncs after a push from outside the flow (sync runs)
	FeatureInvestigate = "investigate" // runs investigations read-only and returns report.json (design §7.8)
	FeatureSiteAudit   = "site-audit"  // runs the daily site audit (HelloReply.SiteAudits, SaveSiteAudit)
)

// HasFeature reports whether the space said its program supports f.
func (d Detected) HasFeature(f string) bool { return slices.Contains(d.Features, f) }

// SpaceUpdate offers a space the control plane's own version of the program.
type SpaceUpdate struct {
	Version  string `json:"version"`
	Revision int    `json:"revision"`
	Build    string `json:"build,omitempty"` // Detected.Build after the update
	URL      string `json:"url"`             // path on the control plane, e.g. /download/cadora-linux-arm64
	SHA256   string `json:"sha256"`
	Size     int64  `json:"size"`
}

// RunEvent is one item a space sends while a run is going.
type RunEvent struct {
	Kind    string  `json:"kind"` // log, activity, usage, quota, progress, steer_missed
	Text    string  `json:"text,omitempty"`
	At      int64   `json:"at,omitempty"`
	ResetAt int64   `json:"resetAt,omitempty"` // ms
	CostUSD float64 `json:"costUSD,omitempty"`
	// Utilization of the engine's subscription window (0..1), when the CLI reports it.
	Utilization float64 `json:"utilization,omitempty"`
	// progress (verify runs): about to run check Current (1-based) of Total.
	Current int `json:"current,omitempty"`
	Total   int `json:"total,omitempty"`
}

// FileChange is the per-path numstat for a development run.
type FileChange struct {
	Path    string `json:"path"`
	Added   int    `json:"added"`
	Deleted int    `json:"deleted"`
	Binary  bool   `json:"binary,omitempty"`
}

// RunResult is a space's final report on a run.
type RunResult struct {
	Quota *engine.QuotaReport `json:"quota,omitempty"`
	engine.TokenUsage
	SessionID   string  `json:"sessionId,omitempty"`
	SessionCost float64 `json:"sessionCostUSD,omitempty"` // the engine session's cumulative cost, when it reports one
	Outcome     string  `json:"outcome"`                  // succeeded, failed, quota; transient is assigned by the scheduler
	Summary     string  `json:"summary"`
	// SelfCheckDispute (dev): checks the space's self-check still failed that the dev bot disputed, with the
	// failures; the task goes to PM's triage instead of a verification that would fail the same way.
	SelfCheckDispute string  `json:"selfCheckDispute,omitempty"`
	Commits          int     `json:"commits"`
	FilesChanged     int     `json:"filesChanged"`
	BaseSHA          string  `json:"baseSha,omitempty"`
	HeadSHA          string  `json:"headSha,omitempty"`
	Pushed           bool    `json:"pushed"`
	CostUSD          float64 `json:"costUSD,omitempty"`
	ResetAt          int64   `json:"resetAt,omitempty"` // ms, when quota comes back
	// NoBranch: the task branch is not on the origin — a dev run that changed nothing, or a verify or
	// integrate run that had nothing to work on. Rerunning verify or integrate cannot fix it.
	NoBranch bool `json:"noBranch,omitempty"`
	// NoCommits: verify found the task branch with no commit of its own over the target.
	NoCommits bool `json:"noCommits,omitempty"`
	// Gate: the completion check of a dev run the bot reported done (spec cadora/dev-output-gate).
	Gate *DevGate `json:"gate,omitempty"`

	// Development card data.
	Files []FileChange `json:"files,omitempty"`

	// Windows: the engine's subscription windows as last reported during the run (Claude only for now).
	Windows []engine.QuotaWindow `json:"windows,omitempty"`

	// verify and integrate runs
	Checks   []flow.CheckResult `json:"checks,omitempty"`
	NoRecipe bool               `json:"noRecipe,omitempty"`
	// OwnRecipe: why verification used the task's own recipe instead of the target branch's; "" when it did
	// not. The task then set the terms it was judged by, so a person confirms the merge.
	OwnRecipe string `json:"ownRecipe,omitempty"`
	// Usecase: the use case script this run wrote, and how the space's own run of it went (usecase.go).
	Usecase       *UsecaseRun `json:"usecase,omitempty"`
	Conflict      bool        `json:"conflict,omitempty"`
	ConflictFiles []string    `json:"conflictFiles,omitempty"`
	// AlreadyIncluded means the target already contained the changes and no commit was created.
	AlreadyIncluded bool   `json:"alreadyIncluded,omitempty"`
	Merged          bool   `json:"merged,omitempty"`
	PushedAt        int64  `json:"pushedAt,omitempty"` // Target push acknowledgement, in Unix milliseconds.
	MergeSHA        string `json:"mergeSha,omitempty"`
	// AutoResolved: conflicted files the space settled by script (rerere, lockfiles, both-side insertions).
	AutoResolved []string `json:"autoResolved,omitempty"`
	// BranchFiles: the files the task branch changes against the target (dev and resolve runs), so the merge
	// queue can tell which tasks touch the same files.
	BranchFiles []string           `json:"branchFiles,omitempty"`
	Screenshots []model.Screenshot `json:"screenshots,omitempty"`

	ScreenshotIssue string `json:"screenshotIssue,omitempty"`
	// Phases is how long each phase of a verification took, in milliseconds (prepare, wait, setup, checks,
	// regression, judge, baseline): where a slow or heavy verification spends its time.
	Phases map[string]int64 `json:"phases,omitempty"`
	// DomIssues: what the DOM check (double scrollbars, horizontal overflow) found on a design run's pages.
	DomIssues []string `json:"domIssues,omitempty"`

	// investigate runs: the report, with evidence uploaded as artifacts.
	Investigation *model.Investigation `json:"investigation,omitempty"`
	// Plan (plan runs) is the technical plan the plan bot wrote (plan.json).
	Plan *model.TechPlan `json:"plan,omitempty"`
	// PlanDraft carries the exact file bytes, including malformed JSON, for server validation.
	PlanDraft *[]byte `json:"planDraft,omitempty"`

	// design runs
	Branch            string `json:"branch,omitempty"`
	PrototypeArtifact string `json:"prototypeArtifact,omitempty"`
	NotesArtifact     string `json:"notesArtifact,omitempty"`
	// SiteArtifact: a code-mode design's static build (.tar.gz), clickable like an HTML prototype.
	SiteArtifact string `json:"siteArtifact,omitempty"`
	NoRetry      bool   `json:"noRetry,omitempty"`
	// PreviewFailure: what failed when a code-mode design's preview did not start.
	PreviewFailure *PreviewFailure `json:"previewFailure,omitempty"`
	// TimedOut: the run hit its single-run time limit (T-241); dev runs free their slot and requeue with
	// their saved progress instead of counting as a rework or failure.
	TimedOut bool `json:"timedOut,omitempty"`
	// EngineFailure: why the model API stopped the run (engine.FailureAuth … FailureConfig), for the task's
	// recovery panel; empty for every other result.
	EngineFailure string `json:"engineFailure,omitempty"`
}

// PreviewFailure is a preview that did not start: the command as it ran and the first useful line of its output.
// It is kept apart from the summary, whose words decide how a failure is classified (transient, environment).
type PreviewFailure struct {
	Command string `json:"command"`
	Error   string `json:"error,omitempty"`
}

func (p PreviewFailure) text() string {
	return "启动命令：" + truncate(p.Command, 4000) + "\n首个错误输出：" + truncate(firstNonEmpty(p.Error, "（没有输出）"), 600)
}

func (p PreviewFailure) markdown() string {
	return "\n\n启动命令：\n\n```sh\n" + truncate(p.Command, 4000) + "\n```\n\n首个错误输出：\n\n```text\n" +
		truncate(firstNonEmpty(p.Error, "（没有输出）"), 600) + "\n```"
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
	if maxSlots, _ := SlotLimits(det); slots > maxSlots {
		slots = maxSlots // no more than its CPU cores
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
	keys := append([]string{}, engine.BuiltinKeys...)
	for _, d := range customEnginesTx(tx) {
		keys = append(keys, d.Key) // defined in the app: missing until the space reports it
	}
	for _, k := range det.Engines {
		if !contains(keys, k) {
			keys = append(keys, k) // plugin engines
		}
	}
	for _, key := range keys {
		state := "missing"
		if have[key] {
			state = "ok"
		}
		if key == "script" && !have[key] {
			continue
		}
		if key == engine.APIEngineKey {
			// The API engine needs no CLI: the space declares it, and it is usable once its settings are complete.
			state = apiEngineState(tx, det)
		}
		if _, err := tx.Exec(`INSERT INTO engine_accounts(space_id,engine,state,limited_until) VALUES(?,?,?,0)
			ON CONFLICT(space_id,engine) DO UPDATE SET state=excluded.state,limited_until=0,limit_reason='',limit_reset=0,limit_source='',limit_bot='',probe_at=0,probe_note='',probes=0,
				utilization=CASE WHEN engine_accounts.state='limited' THEN 0 ELSE engine_accounts.utilization END
			WHERE engine_accounts.state!='limited' OR engine_accounts.limited_until<=?`,
			spaceID, engineLabel(key), state, now); err != nil {
			return err
		}
	}
	return syncAPIInstanceAccounts(tx, spaceID, det, now)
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
	case "antigravity":
		return "Antigravity"
	case "script":
		return "脚本"
	case engine.APIEngineKey:
		return engine.APIEngineLabel
	}
	if id, ok := apiInstanceIDOf(key); ok {
		return apiInstanceLabel(id) // T-266: each API engine instance has an account of its own
	}
	return key
}

// SpaceByToken authenticates a space.
func (s *Store) SpaceByToken(token string) (string, error) {
	return s.SpaceByTokenContext(context.Background(), token, "space.auth")
}

func (s *Store) SpaceByTokenContext(ctx context.Context, token, operation string) (string, error) {
	var id, state string
	reader := s.ReadDB(ctx, operation, "")
	alias := ""
	if operation == "/next.auth" && s.dbTiming != nil {
		alias = s.dbTiming.authAlias(token)
		reader.trace.target.Space, reader.trace.target.Resource = alias, alias
	}
	err := reader.scan("SELECT id, state FROM spaces WHERE token_hash=?", []any{secretHash(token)}, &id, &state)
	if errors.Is(err, sql.ErrNoRows) {
		return "", fail(401, "UNAUTHORIZED", "unknown space token; join again with a new invite")
	}
	if err == nil && alias != "" {
		s.dbTiming.rememberSpace(alias, id)
	}
	if err == nil && state == "disabled" {
		return "", fail(403, "DISABLED", "this space is disabled")
	}
	return id, err
}

type CleanupResult struct {
	ID         string `json:"id"`
	FreedBytes *int64 `json:"freedBytes"`
}

// HelloReply tells a space what to do besides running work.
type HelloReply struct {
	CleanupID string `json:"cleanupId,omitempty"`
	// Update: a newer program for this space; it installs it once its runs finish (when auto-update is on).
	Update *SpaceUpdate `json:"update,omitempty"`
	// Kill: runs it still runs but the control plane has already given up on (lost, canceled, or reassigned).
	Kill      []string        `json:"kill"`
	Knowledge []KnowledgeWant `json:"knowledge"`
	// Checks: projects whose repository access (and GitHub CLI) it should check.
	Checks []CheckWant `json:"checks"`
	// Engines defined in the app; the space offers those whose program is installed.
	Engines []engine.CustomDef `json:"engines"`
	// Slots: how many runs it takes at once (set on the Spaces page).
	Slots int `json:"slots"`
	// HeavyRuns: how many heavy steps it runs at once (Spaces page); 0: its own default.
	HeavyRuns     int               `json:"heavyRuns"`
	ProcessStates map[string]string `json:"processStates,omitempty"`
	Cleanup       []CleanupItem     `json:"cleanup"`
	// Targets: projects whose target branch head it should report (see ReportTargetHeads).
	Targets []TargetWatch `json:"targets,omitempty"`
	// Probes: paused engine accounts to try now (spaces with FeatureProbe, see ReportProbe; T-303).
	Probes []EngineProbe `json:"probes,omitempty"`
	// SiteAudits: projects whose daily site audit it should run now (spaces with FeatureSiteAudit).
	SiteAudits []SiteAuditWant `json:"siteAudits,omitempty"`
	// Usecases: use cases to run on the target branch now (spaces with FeatureUsecase; SaveUsecases).
	Usecases []UsecaseWant `json:"usecases,omitempty"`
}

// Hello marks a space online, updates what it can do, and says what else it should do.
func (s *Store) Hello(spaceID, version string, det Detected, running []string) (HelloReply, error) {
	var kill []string
	var wants []KnowledgeWant
	var checks []CheckWant
	var targets []TargetWatch
	var probes []EngineProbe
	var audits []SiteAuditWant
	var usecases []UsecaseWant
	var slots, heavyRuns int
	err := s.write([]string{TopicSpaces, TopicTasks, TopicMessages, TopicBots, TopicInbox}, func(tx *sql.Tx) error {
		now := s.now()
		var raw string
		var before Detected
		if tx.QueryRow("SELECT detected FROM spaces WHERE id=?", spaceID).Scan(&raw) == nil {
			decodeJSON(raw, &before)
		}
		keepBrowserResult(before, &det)
		if _, err := tx.Exec("UPDATE spaces SET state='online', last_seen=?, version=?, detected=?, cpu=?, memory=? WHERE id=?",
			now, version, encodeJSON(det), describeCPU(det), describeMem(det), spaceID); err != nil {
			return err
		}
		if err := browserNotice(tx, now, spaceID, before, det); err != nil {
			return err
		}
		if running != nil {
			// What the space says it runs right now; the patrol compares it with the slots on record (T-154).
			// An older space that does not send the list leaves no report, so nothing is guessed.
			if _, err := tx.Exec(`INSERT INTO space_reports(space_id,running,at) VALUES(?,?,?)
				ON CONFLICT(space_id) DO UPDATE SET running=excluded.running, at=excluded.at`, spaceID, encodeJSON(running), now); err != nil {
				return err
			}
		}
		for _, id := range running {
			var state, sp string
			err := tx.QueryRow("SELECT state, space_id FROM runs WHERE id=?", id).Scan(&state, &sp)
			if err != nil || state != "running" || sp != spaceID {
				kill = append(kill, id)
			}
		}
		if err := syncEngines(tx, spaceID, det, now); err != nil {
			return err
		}
		if err := s.reconcileSlots(tx, now, spaceID, running); err != nil {
			return err
		}
		wants = knowledgeWants(tx, spaceID, now)
		checks = checkWants(tx, spaceID, now)
		if det.HasFeature(FeatureSiteAudit) {
			audits = siteAuditWants(tx, spaceID, now)
		}
		if det.HasFeature(FeatureUsecase) {
			var err error
			if usecases, err = usecaseWants(tx, spaceID, now); err != nil {
				return err
			}
		}
		targets = targetWatches(tx, spaceID)
		var err error
		if probes, err = dueProbes(tx, spaceID, now); err != nil {
			return err
		}
		tx.QueryRow("SELECT slots, heavy_runs FROM spaces WHERE id=?", spaceID).Scan(&slots, &heavyRuns)
		return nil
	})
	if kill == nil {
		kill = []string{}
	}
	return HelloReply{Kill: kill, Knowledge: wants, Checks: checks, Engines: s.CustomEngines(), Slots: slots, HeavyRuns: heavyRuns, Targets: targets, Probes: probes, SiteAudits: audits, Usecases: usecases}, err
}

func (s *Store) touchSpace(tx *sql.Tx, spaceID string) error {
	_, err := tx.Exec("UPDATE spaces SET state='online', last_seen=? WHERE id=? AND state<>'disabled'", s.now(), spaceID)
	return err
}

// ---------- creating work ----------

var projectSlug = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,39}$`)

// CreateProject adds a project bound to a git repository, with a starting team: PM, one dev bot, one verify bot.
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
	settings := model.ProjectSettings{DesignMode: model.DesignModePrototype, MergeMode: "pr", ReworkCap: 3, HumanWipCap: 4, ApprovalTimeout: "wait", DailyBudget: 20, DevSpaces: []string{}, VerifySpaces: []string{}}
	err := s.write([]string{TopicProjects, TopicBots}, func(tx *sql.Tx) error {
		_, err := tx.Exec("INSERT INTO projects(id,name,repo,target_branch,settings,created) VALUES(?,?,?,?,?,?)", id, name, repo, target, encodeJSON(settings), s.now())
		if err != nil {
			if strings.Contains(err.Error(), "UNIQUE") {
				return fail(409, "EXISTS", "project %s already exists", id)
			}
			return err
		}
		pmKey := defaultPMEngine(tx)
		for i, b := range []model.Bot{
			{ID: id + "-pm", Role: "pm", Name: "PM", Engine: engineLabelOrEmpty(pmKey), EngineKey: pmKey, Avatar: model.Avatar{Seed: 7, Shape: "squircle"}},
			{ID: id + "-dev-1", Role: "dev", Name: "开发-1", Engine: "Claude Code", EngineKey: "claude", Avatar: model.Avatar{Seed: 5, Shape: "round"}},
			{ID: id + "-verify-1", Role: "verify", Name: "验收-1", Engine: "脚本", EngineKey: "script", Avatar: model.Avatar{Seed: 44, Shape: "squircle"}},
			{ID: id + "-design-1", Role: "design", Name: "设计-1", Engine: "Claude Code", EngineKey: "claude", Avatar: model.Avatar{Seed: 31, Shape: "blob"}},
		} {
			if _, err := tx.Exec("INSERT INTO bots("+botCols+",position) VALUES(?,?,?,?,?,'','','idle','','',0,0,1,?,?,'',?)",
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
	return s.write([]string{TopicSpaces, TopicBots}, func(tx *sql.Tx) error {
		added, err := tx.Exec("INSERT OR IGNORE INTO space_assignments(project_id,space_id) VALUES(?,?)", projectID, spaceID)
		if err != nil && strings.Contains(err.Error(), "FOREIGN KEY") {
			return fail(404, "NOT_FOUND", "project or space not found")
		}
		if err != nil {
			return err
		}
		if n, _ := added.RowsAffected(); n > 0 {
			if err := requestChecks(tx, projectID, spaceID, s.now()); err != nil {
				return err
			}
		}
		_, err = tx.Exec(`UPDATE bots SET engine_space_id=? WHERE project_id=? AND engine_space_id IS NULL AND engine_key<>''`, spaceID, projectID)
		return err
	})
}

// NewTask is a task handed to a dev bot by hand (M1–M2; PM triage creates tasks in M3).
type NewTask struct {
	Title string `json:"title"`
	Brief string `json:"brief"`
	Bot   string `json:"bot"`
	// Pool makes Bot only a first choice: the bot pool may hand the work to another suitable bot (another
	// engine when this one is out of quota, a bot for the task's size). Otherwise the task keeps Bot.
	Pool     bool              `json:"pool"`
	Criteria []model.Criterion `json:"criteria"`
	Module   string            `json:"module"`
	Deps     []string          `json:"deps"`
	Platform string            `json:"platform,omitempty"`
	Areas    []string          `json:"areas"`
	// Checks prove the acceptance criteria (each names the criteria it covers). Written by PM or the
	// person, never by the dev bot.
	Checks []model.Check `json:"checks"`
	// Design asks for a prototype first (when the project has the design stage on and a design bot):
	// a design task is created in front, and this task waits for its approval.
	Design bool `json:"design"`
	// DesignReason is why the task does or does not need a design first (PM writes it; shown in the task
	// detail). Kept on the dev task and on the design task in front of it.
	DesignReason string `json:"designReason"`
	// Images are the person's chat images (IDs) the task is built from, e.g. design mockups. The design
	// task in front gets them too; design and dev runs receive them as files.
	Images []string `json:"images"`
	// DesignTask makes this task wait for an existing design task instead of getting its own, so several
	// dev tasks of one redesign share one prototype. Design is ignored when it is set.
	DesignTask string `json:"designTask"`
	// DesignGroup identifies tasks sharing a design within one dispatch.
	DesignGroup string `json:"designGroup"`
	// DesignScope overrides what the design task created for this task covers (title, brief, criteria):
	// PM sets it when one design task serves several dev tasks.
	DesignScope *DesignScope `json:"-"`
	// Priority (high/medium/low) decides where the task enters the queue; Size (small/medium/large) is
	// the expected amount of work. Both default to medium.
	Priority string `json:"priority"`
	Size     string `json:"size"`
	// Labels: any of model.PresetLabels or custom ones, zero or more.
	Labels []string `json:"labels"`
	// Parent makes this a sub-task of another open task of the same project. Sub-tasks cannot have
	// sub-tasks of their own (one level), so the board can fold them under the parent's card.
	Parent string `json:"parent"`
	// APIInstance pins the task to one API engine instance (T-266): its runs use that instance and wait
	// for it. Bot must run on the API engine. 0: whichever instance can take it.
	APIInstance int64 `json:"apiInstanceId"`
	// Journey is the real use that proves the whole dispatch (on any one of its tasks; see journey.go).
	Journey *model.Journey `json:"journey,omitempty"`
	// Usecase is what the person does and sees when this task is done (usecase.go).
	Usecase *UsecaseInput `json:"usecase,omitempty"`
	// NoBehaviour: nothing a user could see changes, so reading the code may prove a criterion.
	NoBehaviour bool `json:"noBehaviour,omitempty"`
	// By is "pm" when PM created the task: it hands it out with an @mention in the group, and its
	// acceptance criteria are marked as written by the system until the person edits them.
	By string `json:"-"`
}

// DesignScope is what a shared design task covers.
type DesignScope struct {
	Title    string
	Brief    string
	Criteria []model.Criterion
}

func (s *Store) CreateTask(projectID string, in NewTask) (*model.Task, error) {
	tasks, err := s.CreateTasks(projectID, "", []NewTask{in})
	if err != nil {
		return nil, err
	}
	return &tasks[0], nil
}

type preparedTask struct {
	manualPlatformLabels bool
	NewTask
	readyChecks []flow.Check
	id          string
}

func (s *Store) prepareTask(projectID string, in NewTask) (*preparedTask, error) {
	in.Title, in.Brief = strings.TrimSpace(in.Title), strings.TrimSpace(in.Brief)
	if in.Title == "" || utf8.RuneCountInString(in.Title) > 120 {
		return nil, fail(400, "INVALID", "title must be 1 to 120 characters")
	}
	if utf8.RuneCountInString(in.Brief) > 20000 {
		return nil, fail(400, "INVALID", "brief is too long")
	}
	if in.DesignReason = strings.TrimSpace(in.DesignReason); utf8.RuneCountInString(in.DesignReason) > 500 {
		return nil, fail(400, "INVALID", "designReason must be at most 500 characters")
	}
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	b, err := s.Bot(in.Bot)
	if err != nil {
		return nil, err
	}
	if b.ProjectID != projectID || b.Role != "dev" || b.Deleted {
		return nil, fail(400, "INVALID", "%s is not a dev bot of this project", in.Bot)
	}
	if b.EngineKey == "" {
		return nil, fail(400, "INVALID", "bot %s has no engine that can run on a space", b.Name)
	}
	for i, c := range in.Criteria {
		if c.ID == "" {
			in.Criteria[i].ID = fmt.Sprintf("C%d", i+1)
		}
	}
	if in.By == "pm" {
		for i := range in.Criteria {
			in.Criteria[i].AutoGenerated = true
		}
	}
	if in.Priority, err = normPriority(in.Priority); err != nil {
		return nil, err
	}
	if in.Size, err = normSize(in.Size); err != nil {
		return nil, err
	}
	if in.Labels, err = normLabels(in.Labels); err != nil {
		return nil, err
	}
	target, err := scopePlatform(in.Areas, in.Platform)
	if err != nil {
		return nil, err
	}
	manual := labelPlatform(in.Labels) != 0
	if !manual {
		in.Labels, err = normLabels(withPlatform(in.Labels, target))
		if err != nil {
			return nil, err
		}
	}
	if in.Images, err = s.projectImages(projectID, in.Images); err != nil {
		return nil, err
	}
	if in.Usecase, err = cleanUsecase(in.Usecase); err != nil {
		return nil, err
	}
	if in.Usecase != nil {
		in.Criteria = append(slices.Clone(in.Criteria), usecaseCriterion(in.Usecase, in.By))
		// The use case script is what stays behind and is replayed: no second test for the same thing.
		for i := range in.Criteria {
			in.Criteria[i].Keep = in.Criteria[i].Keep && in.Criteria[i].Guard
		}
	}
	readyChecks, criteria := flow.Ready(model.Task{Title: in.Title, Criteria: in.Criteria})
	criteria = otherEndGuard(in.Labels, in.Areas, criteria)
	checks, err := validChecks(in.Checks, criteria)
	if err != nil {
		return nil, err
	}
	in.Criteria, in.Checks = criteria, checks
	return &preparedTask{NewTask: in, manualPlatformLabels: manual, readyChecks: readyChecks}, nil
}

func (s *Store) insertTask(tx *sql.Tx, projectID string, task *preparedTask, designs map[string]string, cards *dispatchBatch, deps *depIndex) error {
	in := task.NewTask
	criteria, checks := in.Criteria, in.Checks
	var id string
	group := strings.TrimSpace(in.DesignGroup)
	if in.Design && strings.TrimSpace(in.DesignTask) == "" {
		in.DesignTask = designs[group]
	}
	var err error
	now := s.now()
	designID := ""
	designMode := model.DesignModeOff
	designPrototype := ""
	if in.DesignTask = strings.TrimSpace(in.DesignTask); in.DesignTask != "" {
		p, err := projectTx(tx, projectID)
		if err != nil {
			return err
		}
		designMode = p.Settings.EffectiveDesignMode()
		var kind, state, proj string
		err = tx.QueryRow("SELECT kind, state, project_id, prototype_id FROM tasks WHERE id=?", in.DesignTask).Scan(&kind, &state, &proj, &designPrototype)
		if err != nil || proj != projectID {
			return fail(400, "INVALID", "design task %s does not exist in this project", in.DesignTask)
		}
		if kind != "design" || state == "canceled" {
			return fail(400, "INVALID", "%s is not an open design task", in.DesignTask)
		}
		if state != "done" {
			designPrototype = "" // set when the prototype is approved
		}
		designID = in.DesignTask
	} else if in.Design {
		p, err := projectTx(tx, projectID)
		if err != nil {
			return err
		}
		designMode = p.Settings.EffectiveDesignMode()
		if designID, err = s.createDesignTask(tx, now, projectID, in, criteria, p.Settings, cards); err != nil {
			return err
		}
		if designID != "" {
			designs[group] = designID
		}
	}
	reproID := ""
	if in.Usecase != nil && in.Usecase.Kind == usecaseFix {
		if reproID, err = s.createReproTask(tx, now, projectID, in, cards); err != nil {
			return err
		}
	}
	if id, err = nextFreeID(tx, "task", "T-", "tasks"); err != nil {
		return err
	}
	// Recognize the allocated ID so a self-reference gets the same error as an edit.
	deps.ids[id] = true
	if in.Deps, err = deps.resolveDeps(in.Deps); err != nil {
		return err
	}
	if designID != "" && !slices.Contains(in.Deps, designID) {
		in.Deps = append(in.Deps, designID)
	}
	if reproID != "" {
		in.Deps = append(in.Deps, reproID)
	}
	if err := deps.ancestors.validate(id, in.Deps); err != nil {
		return err
	}
	if _, err := tx.Exec("INSERT INTO tasks("+taskCols+") VALUES(?,?,'dev',?,'ready','',?,?,?,0,?,'','','','[]',?,?,?,'',?)",
		id, projectID, in.Title, in.Bot, encodeJSON(criteria), encodeJSON(orEmpty(in.Deps)), brand.BranchPrefix+id, now, in.Brief, encodeJSON(orEmpty(in.Areas)), encodeJSON(checks)); err != nil {
		return err
	}
	task.id = id
	if in.Usecase != nil {
		kind := in.Usecase.Kind
		if reproID == "" {
			kind = usecaseNew // nobody can reproduce it first: the script is written when it is verified
		}
		if err := insertUsecase(tx, now, id, projectID, reproID, kind); err != nil {
			return err
		}
	}
	if in.NoBehaviour {
		if err := addFlags(tx, id, flagNoBehaviour); err != nil {
			return err
		}
	}
	if !in.Pool {
		if _, err := tx.Exec("UPDATE tasks SET bot_pinned=1 WHERE id=?", id); err != nil {
			return err
		}
	}
	if in.APIInstance != 0 {
		if err := setTaskAPIInstance(tx, id, in.Bot, in.APIInstance); err != nil {
			return err
		}
	}
	if in.Parent != "" || in.Module != "" {
		if _, err := tx.Exec("UPDATE tasks SET parent_id=?,module=? WHERE id=?", in.Parent, strings.TrimSpace(in.Module), id); err != nil {
			return err
		}
	}
	if in.DesignReason != "" {
		if _, err := tx.Exec("UPDATE tasks SET design_reason=? WHERE id=?", in.DesignReason, id); err != nil {
			return err
		}
	}
	if len(in.Images) > 0 {
		if _, err := tx.Exec("UPDATE tasks SET ref_images=? WHERE id=?", encodeJSON(in.Images), id); err != nil {
			return err
		}
	}
	if designPrototype != "" {
		if _, err := tx.Exec("UPDATE tasks SET prototype_id=? WHERE id=?", designPrototype, id); err != nil {
			return err
		}
	}
	if err := enqueue(tx, id, in.Priority, in.Size); err != nil {
		return err
	}
	if task.manualPlatformLabels {
		if err := markManual(tx, id); err != nil {
			return err
		}
	}
	if err := setLabels(tx, id, in.Labels); err != nil {
		return err
	}
	if err := queueRun(tx, now, id, "dev", in.Bot, 1); err != nil {
		return err
	}
	note := truncate(firstNonEmpty(in.Brief, in.Title), 160)
	if designID != "" && designPrototype == "" {
		note = fmt.Sprintf("等 %s 的原型确认后再开发", designID)
		if designMode == model.DesignModeCode {
			note = fmt.Sprintf("等 %s 的设计确认后再开发", designID)
		}
	} else if in.By != "pm" {
		for _, c := range task.readyChecks {
			if c.Outcome == flow.AutoFill {
				note += "（" + c.Detail + "）"
			}
		}
	}
	cards.add(id, in.Title, in.Bot, note, len(criteria))
	return nil
}

func nextFreeID(tx *sql.Tx, counter, prefix, table string) (string, error) {
	for {
		id, err := nextID(tx, counter, prefix)
		if err != nil {
			return "", err
		}
		var n int
		tx.QueryRow("SELECT COUNT(*) FROM "+table+" WHERE id=?", id).Scan(&n)
		if n == 0 {
			return id, nil
		}
	}
}

// queueRun adds a run to the queue. Integrate runs have no bot (git work done by the space itself).
func queueRun(tx *sql.Tx, now int64, taskID, kind, botID string, attempt int) error {
	id, err := nextFreeID(tx, "run", "R-", "runs")
	if err != nil {
		return err
	}
	engine := "git"
	if botID != "" {
		tx.QueryRow("SELECT engine FROM bots WHERE id=?", botID).Scan(&engine)
	}
	_, err = tx.Exec("INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,attempt,summary) VALUES(?,?,?,?,'',?,'queued',0,?,?,'排队中')", id, taskID, kind, botID, engine, now, attempt)
	return err
}

// initialRunKind is also the step that takes over when a task is sent back for rework.
func initialRunKind(taskKind string) string {
	switch taskKind {
	case "design", "knowledge", "investigate", "plan":
		return taskKind
	default:
		return "dev"
	}
}

// ---------- taking work ----------

var runTaskStates = map[string]string{
	"dev": "developing", "design": "designing", "knowledge": "developing", "verify": "verifying", "integrate": "integrating",
	"resolve":     "integrating", // conflict resolution is part of the merge queue
	"sync":        "verifying",   // bringing a verified task up to date ends in verifying it again
	"investigate": "investigating",
	"plan":        "designing", // writing a technical plan is the plan task's design step
}

// runnableTaskState uses the run (r) and task (t) aliases in scheduler queries.
const runnableTaskState = `(t.kind<>'design' OR r.kind='design') AND (t.kind<>'plan' OR r.kind='plan') AND CASE r.kind
	WHEN 'dev' THEN t.state IN ('ready','developing')
	WHEN 'design' THEN t.state IN ('ready','designing')
	WHEN 'knowledge' THEN t.state IN ('ready','developing')
	WHEN 'investigate' THEN t.state IN ('ready','investigating')
	WHEN 'plan' THEN t.state IN ('ready','designing')
	WHEN 'verify' THEN t.state='verifying'
	WHEN 'integrate' THEN t.state='integrating'
	WHEN 'resolve' THEN t.state='integrating'
	WHEN 'sync' THEN t.state='verifying'
	ELSE 0 END`

// liveRun is a run that really holds a slot (T-232): the space is running it and its task is still
// in that run's phase (developing, verifying, merging...). A run whose task already moved on (merged,
// canceled, back in the queue) is ended in fact; Sweep retires it, but until then it must not count as
// occupancy anywhere — the board, the space page, PM status and the "slots full" check all use this.
// Uses the run (r) and task (t) aliases.
const liveRun = `r.state='running' AND (` + runnableTaskState + `)`

// MergeSlotsPerSpace is independent of the space's configured worker slots.
// Workers can claim either kind. The dispatch transaction enforces both limits.
const MergeSlotsPerSpace = 1

const regularSlot = liveRun + " AND r.kind<>'integrate'"

func mergesOnSpace(spaceExpr string) string {
	return `(SELECT COUNT(*) FROM runs r JOIN tasks t ON t.id=r.task_id WHERE r.space_id=` + spaceExpr + ` AND ` + liveRun + ` AND r.kind='integrate')`
}

func liveRunsOnSpace(spaceExpr string) string {
	return `(SELECT COUNT(*) FROM runs r JOIN tasks t ON t.id=r.task_id WHERE r.space_id=` + spaceExpr + ` AND ` + regularSlot + `)`
}

// NextRun hands the first suitable queued run to a space, or returns nil when there is nothing for it.
// Claim a ready merge in FIFO order, then ordinary work in task queue order.
// Suitable: the project lets this space do this kind of work, the scheduling rules allow it
// (dependencies, overlapping changes, how much waits on the person, one merge at a time), and for
// a run assigned to a bot uses its bound space and engine.
// NextRun hands a space its next run (nil: nothing for it now). Every answer is recorded for the
// dispatch watch (T-171): a failing /next stops all dispatch while the control plane looks healthy.
func (s *Store) NextRun(spaceID string) (*RunSpec, error) {
	return s.NextRunContext(context.Background(), spaceID)
}

func (s *Store) NextRunContext(ctx context.Context, spaceID string) (*RunSpec, error) {
	trace := s.dbTrace("/next", spaceID, "")
	var spec *RunSpec
	var planUnsupported bool
	outcome := trace.start("attempt")
	err := s.writeDB(ctx, &trace, []string{TopicTasks, TopicMessages, TopicBots, TopicSpaces}, func(tx *sql.Tx, trace *dbTrace) (err error) {
		phase := trace.start("heartbeat_write")
		defer func() {
			phase.end(err)
			if err == nil {
				trace.holdResult = "empty"
				if spec != nil {
					trace.holdResult = "claimed"
				} else if planUnsupported {
					trace.holdResult = "plan_unsupported"
				}
			}
		}()
		step := func(stage string) {
			phase.end(nil)
			phase = trace.start(stage)
		}
		if err := s.touchSpace(tx, spaceID); err != nil {
			return err
		}
		step("eligibility")
		var slots, busy int
		var spaceName, spaceState string
		if err := tx.QueryRow("SELECT slots, name, state FROM spaces WHERE id=?", spaceID).Scan(&slots, &spaceName, &spaceState); errors.Is(err, sql.ErrNoRows) {
			// Deleted while it was waiting for work.
			return fail(401, "UNAUTHORIZED", "this space was removed")
		} else if err != nil {
			return err
		}
		var merging int
		if err := tx.QueryRow("SELECT "+liveRunsOnSpace("?")+","+mergesOnSpace("?"), spaceID, spaceID).Scan(&busy, &merging); err != nil {
			return err
		}
		if spaceState == "disabled" || busy >= slots && merging >= MergeSlotsPerSpace {
			return nil
		}
		now := s.now()
		cands, err := dispatchCandidates(tx, now, merging < MergeSlotsPerSpace, busy < slots)
		if err != nil {
			return err
		}
		checks := newDispatchChecks(spaceID, now, s.day(now), nil)
		var spacePlan *spaceSharePlan
		fair := busy < slots && slotPolicyTx(tx)

		plans := map[string]map[string]flow.BotShare{}
		for i := 0; i < len(cands); i++ {
			if cands[i].kind != "integrate" && spacePlan == nil {
				step("project_shares")
				spacePlan, err = s.spaceSharesTx(tx, spaceID, now, checks, cands[i:])
				if err != nil {
					return dispatchReadFail("计算项目槽位份额", err)
				}
				if fair {
					spacePlan.orderCandidates(cands[i:])
				}
				step("eligibility")
			}
			c := cands[i]
			if c.container {
				// Sub-tasks were hung under it after it was queued: it is a container now, not work to run.
				step("container_repair")
				if ok, err := adoptAsContainer(tx, s.now(), c.taskID); err != nil {
					return err
				} else if ok {
					if err := say(tx, s.now(), c.projectID, "pm", adoptLine(c.taskID)); err != nil {
						return err
					}
					step("eligibility")
					continue
				}
				step("eligibility")
			}
			check, err := checks.check(tx, c)
			if err != nil {
				return err
			}
			if check.overRuns {
				step("write")
				if err := s.parkOverRuns(tx, c.runID, c.taskID, c.usedRuns); err != nil {
					return err
				}
				step("eligibility")
				continue
			}
			if check.reason != "" {
				s.noteSkip(c.runID, spaceID, spaceName, check.reason)
				planUnsupported = planUnsupported || c.kind == "plan" && check.unsupported
				if check.bindingFailure {
					step("write")
					if err := reportDispatchBindingFailure(tx, now, c.taskID, c.projectID, c.kind, check.reason); err != nil {
						return err
					}
					step("eligibility")
				}
				continue
			}
			st, sit := checks.settings[c.projectID], checks.situations[c.projectID]
			pool, useBinding := check.pool, check.useBinding
			if useBinding {
				c.engineKey, c.engine = check.bindingKey, engineLabel(check.bindingKey)
			}
			if c.kind == "resolve" {
				// The bot is the cheapest one that can run here now.
				b, ok := pickResolveBot(tx, spaceID, c.projectID)
				if !ok {
					continue
				}
				c.botID, c.botName, c.engine, c.engineKey, c.fallback, c.model = b.id, b.name, b.engine, b.engineKey, "", b.model
				step("write")
				_, err := tx.Exec("UPDATE runs SET bot_id=?, engine=? WHERE id=?", b.id, b.engine, c.runID)
				if err != nil {
					return err
				}
				step("eligibility")
			}
			var shares map[string]flow.BotShare
			if c.kind == "dev" || c.kind == "verify" {
				shares = plans[c.projectID]
				if shares == nil {
					step("bot_shares")
					project := spacePlan.project(c.projectID)
					available := max(project.Available, project.Running+1)
					plan, err := s.slotSharesTx(tx, c.projectID, spaceID, available, project.Running, slots-busy, true, st, sit, cands, spacePlan.ready)
					if err != nil {
						return dispatchReadFail("计算槽位份额", err)
					}
					shares = map[string]flow.BotShare{}
					for _, b := range plan.Bots {
						shares[b.BotID] = b
					}
					plans[c.projectID] = shares
					step("eligibility")
				}
				// Verification still uses the task's developer share.
				if c.kind == "dev" {
					if !pool && shares[c.botID].Additional == 0 {
						s.noteSkip(c.runID, spaceID, spaceName, "槽位已用，"+c.botName+" 的槽位份额已用完")
						continue
					}
				} else if b, exists := shares[c.owner]; exists && b.Additional == 0 {
					s.noteSkip(c.runID, spaceID, spaceName, "槽位已用，开发 bot 的份额已用完（验收用的是它的份额）")
					continue
				}
			}
			if pool {
				if c.kind != "dev" {
					if _, held := botQuotaHold(tx, c.projectID, c.botID, c.kind); held {
						s.noteSkip(c.runID, spaceID, spaceName, c.botName+" 的额度用完了")
						continue
					}
				}
				// Pool task: the bot that can run it here now (see pickPoolBot).
				if owner := check.groupOwner; owner != "" {
					shares = map[string]flow.BotShare{owner: shares[owner]}
				}
				b, ok := pickRankedBot(tx, spaceID, c.projectID, c.kind, c.size, c.botID, shares, false, c.apiInstance)
				if !ok {
					why := "这个空间上没有能接它的 bot（额度用完或接不了这个大小）"
					if _, ready := spacePlan.ready[c.runID]; ready {
						why = "槽位已用，能接这个任务的 bot 份额已用完"
					}
					s.noteSkip(c.runID, spaceID, spaceName, why)
					continue
				}
				if b.id != c.botID {
					c.botID, c.botName, c.engine, c.engineKey, c.fallback, c.model = b.id, b.name, b.engine, b.engineKey, b.fallback, b.model
					step("write")
					if _, err := tx.Exec("UPDATE runs SET bot_id=?, engine=? WHERE id=?", b.id, b.engine, c.runID); err != nil {
						return err
					}
					if _, err := tx.Exec("UPDATE tasks SET bot_id=? WHERE id=?", b.id, c.taskID); err != nil {
						return err
					}
					if err := syncDispatch(tx, c.projectID, c.taskID, b.id); err != nil {
						return err
					}
					step("eligibility")
				}
			}
			engineKey, engineName, primaryKey, apiInstance, why := dispatchEngine(tx, spaceID, c, useBinding)
			if why != "" {
				s.noteSkip(c.runID, spaceID, spaceName, why)
				continue
			}
			step("prepare")
			maxMins := runMinutes(c.size)
			if c.kind == "dev" {
				maxMins = devTimeoutMinutes(st)
			}
			sp := RunSpec{RunID: c.runID, Kind: c.kind, TaskID: c.taskID, ProjectID: c.projectID, Attempt: c.attempt, Title: c.title,
				Repo:   RepoSpec{URL: c.repo, Target: c.target, Branch: c.branch},
				Engine: EngineSpec{Key: engineKey, Model: c.model, MaxMinutes: maxMins},
				Merge:  MergeSpec{Mode: st.MergeMode}}
			where := fmt.Sprintf("%s @ %s", engineName, spaceName)
			if isAPIKey(engineKey) && (agentRun(c.kind) || c.kind == "resolve") {
				// The API engine (T-216): its own settings, the key for the space only (see redactSpec). The
				// run, its limits and its usage ledger rows are under the API engine's own name (T-217), or
				// under the instance it runs on (T-266): the space gets the adapter key "api" either way.
				sp.Engine.Key = engine.APIEngineKey
				sp.Engine.MaxTurns = engine.DefaultAPIMaxTurns
				if apiInstance != nil {
					r, err := dispatchAPIInstanceByID(tx, apiInstance.ID)
					if err != nil {
						return err
					}
					conf := r.config()
					sp.Engine.API = &conf
					sp.Engine.APIInstance = apiInstance
					engineName = apiInstanceLabel(apiInstance.ID)
					where = fmt.Sprintf("%s @ %s", apiInstanceDisplay(tx, apiInstance.Key), spaceName)
				} else {
					sp.Engine.API = apiEngineSpec(tx)
					engineName = engine.APIEngineLabel
					where = fmt.Sprintf("%s @ %s", engineName, spaceName)
				}
			}
			// The bot's model ladder: the rung for this kind of run and task size, on its primary engine only.
			applyTier(tx, &sp, c.botID, c.size)
			// A rework continues the previous dev session when it runs on the same engine; whether it is the
			// same space is the space's call (it resumes only in the session's own directory, see EngineSpec).
			// Another engine, or nothing to resume, starts a fresh session with the full brief.
			var session devSession
			if (c.kind == "dev" || c.kind == "investigate") && strings.TrimSpace(c.lastReport) != "" {
				if session, err = previousSession(tx, c.taskID, c.botID, c.kind); err != nil {
					return err
				}
				// An API run has no CLI session to continue: it gets the full brief (and the task branch with
				// the earlier progress).
				if session.engine == sp.Engine.Key && !isAPIKey(engineKey) {
					sp.Engine.SessionID, sp.Engine.SessionRun, sp.Engine.ResumePrompt = session.id, session.run, c.lastReport
					sp.Engine.SessionCost = session.cost
				}
			}
			if (agentRun(c.kind) || c.kind == "resolve") && !engine.Builtin(sp.Engine.Key) {
				if d, ok := customEngineTx(tx, sp.Engine.Key); ok {
					sp.Engine.Custom = &d
				}
			}
			if sp.Engine.Key == "script" && agentRun(c.kind) {
				// The script engine runs the task's brief as a shell command (tests, simple chores).
				sp.Engine.Command = c.brief
			}
			var criteria []model.Criterion
			decodeJSON(c.criteria, &criteria)
			if c.kind == "dev" {
				sp.Brief = renderBrief(c.taskID, c.title, c.brief, criteria, c.branch, c.lastReport)
				html, protoBranch, protoCommit := prototypeRef(tx, c.prototypeID)
				if html != "" {
					sp.Files = append(sp.Files, RunFile{ArtifactID: html, Path: "prototype/index.html"})
					sp.Brief = strings.Replace(sp.Brief, "## 工作方式", designDevBriefSection(prototypeSpecUpdates(tx, c.prototypeID))+"## 工作方式", 1)
				} else if protoBranch != "" || protoCommit != "" {
					if protoBranch != "" {
						sp.Repo.StartBranch = protoBranch
					}
					sp.Brief = strings.Replace(sp.Brief, "## 工作方式", codeDesignDevBriefSection(protoBranch, protoCommit)+"## 工作方式", 1)
				}
			}
			if c.kind == "design" {
				prevHTML, prevBranch, prevCommit := prototypeRef(tx, c.prototypeID)
				if designRunsInCode(tx, c.prototypeID, c.branch, st) {
					sp.DesignMode = model.DesignModeCode
					sp.DeliveredSHA = prevCommit
					sp.Repo.Branch = firstNonEmpty(prevBranch, sp.Repo.Branch, brand.BranchPrefix+c.taskID)
					step("write")
					if _, err := tx.Exec("UPDATE tasks SET branch=? WHERE id=? AND branch=''", sp.Repo.Branch, c.taskID); err != nil {
						return err
					}
					step("prepare")
					sp.Brief = renderCodeDesignBrief(c.taskID, c.title, c.brief, sp.Repo.Branch, criteria, c.lastReport, c.prototypeID != "")
				} else {
					sp.DesignMode = model.DesignModePrototype
					sp.Brief = renderDesignBrief(c.taskID, c.title, c.brief, criteria, c.lastReport, prevHTML != "")
					if prevHTML != "" {
						sp.Files = append(sp.Files, RunFile{ArtifactID: prevHTML, Path: "previous.html"})
					}
				}
				if c.prototypeID != "" {
					images, err := feedbackImages(tx, c.prototypeID)
					if err != nil {
						return err
					}
					if len(images) > 0 {
						sp.Brief += "\n## 本次修改意见附图\n请结合这些原图处理上一版的修改意见。\n"
						for _, im := range images {
							path := "feedback/" + im.ID + imageTypes[im.Mime]
							sp.Files = append(sp.Files, RunFile{ArtifactID: im.ID, Path: path, InputImage: true})
							sp.Brief += "- {{file:" + path + "}}\n"
						}
					}
				}
			}
			if c.kind == "verify" || c.kind == "integrate" || c.kind == "dev" {
				// Integrate reruns the task's own checks after syncing the latest target in (spec cadora/merge-strategy).
				// A dev run runs them, with the kept criteria's regression tests, before it hands over (space selfcheck.go).
				decodeJSON(c.checks, &sp.Checks)
			}
			if c.kind == "dev" {
				for _, cr := range criteria {
					if cr.Keep {
						sp.Keep = append(sp.Keep, cr)
					}
				}
				if sec := devChecksSection(sp.Checks); sec != "" {
					sp.Brief = strings.Replace(sp.Brief, "## 工作方式", sec+"## 工作方式", 1)
				}
			}
			if sp.Usecase, err = usecaseSpec(tx, c.taskID, c.kind, criteria); err != nil {
				return err
			}
			if c.kind == "verify" {
				sp.Packs = projectPacks(tx, c.projectID)
				for _, cr := range criteria {
					if cr.Keep {
						sp.Keep = append(sp.Keep, cr)
					}
				}
				sp.CodeProof = sp.Usecase != nil || taskFlagged(tx, c.taskID, flagNoBehaviour)
				aiVerifySpec(&sp, c.title, c.brief, criteria, func(k string) (engine.CustomDef, bool) { return customEngineTx(tx, k) }, rechecking(tx, c.taskID))
				// The rules for verify and the change areas: the AI check judges the criteria against them too.
				// Verify runs never carried rules before, so every rule addressed to verify went unread.
				if strings.Contains(sp.Brief, verifyRulesMarker) {
					var areas []string
					decodeJSON(c.areas, &areas)
					if ks, use := knowledgeSection(knowledgeTx(tx, c.projectID), areas, "verify"); ks != "" {
						sp.Brief = strings.Replace(sp.Brief, verifyRulesMarker, ks+verifyRulesNote+verifyRulesMarker, 1)
						sp.Knowledge = &use
					}
				}
			}
			if c.kind == "plan" {
				sp.Engine.ReadOnly = true
				sp.Engine.MaxMinutes = max(sp.Engine.MaxMinutes, PlanMinutes)
				var rewrite planRewrite
				prev := latestPlan(tx, c.taskID)
				if prev != nil {
					if err := tx.QueryRow(`SELECT COALESCE(
						(SELECT answer_through FROM plan_repairs WHERE task_id=?),
						(SELECT MAX(id) FROM plan_answers WHERE task_id=?), 0)`, c.taskID, c.taskID).Scan(&sp.PlanAnswerThrough); err != nil {
						return err
					}
					if sp.PlanAnswerThrough > 0 {
						var err error
						rewrite, err = loadPlanRewrite(tx, c.taskID, sp.PlanAnswerThrough)
						if err != nil {
							return err
						}
					}
				}
				sp.Brief = renderPlanBrief(c.taskID, c.title, c.brief, criteria, c.target, c.lastReport, prev, rewrite)
				// The plan bot gets the rules meant for it (e.g. how to split a hot shared file), like dev and design.
				var areas []string
				decodeJSON(c.areas, &areas)
				if ks, use := knowledgeSection(knowledgeTx(tx, c.projectID), areas, "plan"); ks != "" {
					sp.Brief += "\n" + ks
					sp.Knowledge = &use
				}
			}
			if c.kind == "investigate" {
				sp.Engine.ReadOnly = true
				sp.Brief = renderInvestigateBrief(tx, c.taskID, c.projectID, c.title, c.brief, c.lastReport, sp.Engine.SessionID != "")
				if sp.Engine.SessionID != "" {
					sp.Engine.ResumePrompt = investigateResumePrompt(c.lastReport)
				}
				switch {
				case sp.Usecase != nil:
					sp.Services = true
					sp.Engine.SessionID, sp.Engine.SessionRun, sp.Engine.ResumePrompt, sp.Engine.SessionCost = "", "", "", 0
					sp.Engine.MaxMinutes = max(sp.Engine.MaxMinutes, VerifyAIMinutes)
					sp.Brief = renderReproBrief(c.taskID, c.title, c.brief, flow.RecipePath, c.lastReport)
				case taskFlagged(tx, c.taskID, flagJourney):
					// Every walk starts from the first step, in a session of its own.
					sp.Services = true
					sp.Engine.SessionID, sp.Engine.SessionRun, sp.Engine.ResumePrompt, sp.Engine.SessionCost = "", "", "", 0
					sp.Engine.MaxMinutes = max(sp.Engine.MaxMinutes, VerifyAIMinutes)
					sp.Brief = renderJourneyBrief(c.taskID, c.title, c.brief, c.target, c.lastReport, flow.RecipePath)
				case taskFlagged(tx, c.taskID, flagDiscuss):
					sp.Brief = renderDiscussBrief(tx, c.taskID, c.projectID, c.title, c.brief)
					if sp.Engine.SessionID != "" {
						sp.Engine.ResumePrompt = discussResumePrompt(c.lastReport)
					}
				}
				if files, section := refImages(tx, c.taskID, "investigate"); len(files) > 0 {
					sp.Files = append(sp.Files, files...)
					sp.Brief = strings.Replace(sp.Brief, "## 交付", section+"## 交付", 1)
				}
			}
			if c.kind == "resolve" {
				sp.Engine.MaxMinutes = 30
				sp.Brief = renderResolveBrief(tx, c.taskID, c.title, c.brief, criteria, c.target)
			}
			if c.kind == "knowledge" {
				sp.Writes = knowledgeWrites(tx, c.taskID)
			}
			if c.kind == "dev" || c.kind == "design" {
				// The images and screenshots of his latest rejection, which the report refers to.
				have := map[string]bool{}
				for _, f := range sp.Files {
					have[f.Path] = true
				}
				for _, f := range rejectionFiles(tx, c.taskID, c.kind == "dev") {
					if !have[f.Path] {
						sp.Files = append(sp.Files, f)
					}
				}
				// The person's reference images (design mockups) go along as files.
				if files, section := refImages(tx, c.taskID, c.kind); len(files) > 0 {
					sp.Files = append(sp.Files, files...)
					marker := map[string]string{"dev": "## 工作方式", "design": "## 交付"}[c.kind]
					if strings.Contains(sp.Brief, marker) {
						sp.Brief = strings.Replace(sp.Brief, marker, section+marker, 1)
					} else {
						sp.Brief += "\n" + section
					}
				}
				// Project knowledge that applies to this run (design §7.3).
				var areas []string
				decodeJSON(c.areas, &areas)
				ks, use := knowledgeSection(knowledgeTx(tx, c.projectID), areas, c.kind)
				if ks != "" {
					sp.Knowledge = &use
					marker := map[string]string{"dev": "## 工作方式", "design": "## 交付"}[c.kind]
					if strings.Contains(sp.Brief, marker) {
						sp.Brief = strings.Replace(sp.Brief, marker, ks+marker, 1)
					} else {
						sp.Brief += "\n" + ks
					}
				}
			}
			step("write")
			spec = &sp
			if fair && c.kind != "integrate" {
				s.noteProjectTurn(spaceID, spaceName, spacePlan, c, cands[i+1:])
			}
			now := s.now()
			if _, err := tx.Exec("UPDATE runs SET state='running', space_id=?, started=?, heartbeat=?, spec=?, engine=?, summary='开工' WHERE id=?", spaceID, now, now, encodeJSON(redactSpec(sp)), firstNonEmpty(engineName, "git"), sp.RunID); err != nil {
				return err
			}
			taskState := runTaskStates[c.kind]
			if _, err := tx.Exec("UPDATE tasks SET state=?, parked_reason='', updated=? WHERE id=?", taskState, now, sp.TaskID); err != nil {
				return err
			}
			if c.botID != "" {
				act := map[string]string{"dev": "准备工作区", "verify": "准备验收", "design": "看现有界面", "resolve": "解决合并冲突", "investigate": "开始调查"}[c.kind]
				if _, err := tx.Exec("UPDATE bots SET status='working', current_task_id=?, activity=?, space_id=?, last_seen=? WHERE id=?", sp.TaskID, act, spaceID, now, c.botID); err != nil {
					return err
				}
			}
			if c.kind == "verify" {
				return startAcceptance(tx, now, sp.ProjectID, sp.TaskID, sp.RunID, c.botID, spaceName, sp.Attempt)
			}
			// The bot that takes the step says so itself; steps without a bot (merge, knowledge) are PM's.
			var text string
			switch c.kind {
			case "dev":
				if c.prototypeID != "" && c.lastReport == "" && sp.Attempt == 1 {
					text = fmt.Sprintf("我接过 %s 的设计开始开发（%s）", sp.TaskID, where)
				} else {
					text = fmt.Sprintf("我开始开发 %s（%s）", sp.TaskID, where)
				}
				if engineKey != primaryKey {
					text += "，主引擎额度快用完或不可用，我改用备用引擎"
				}
			case "design":
				if sp.DesignMode == model.DesignModeCode {
					text = fmt.Sprintf("我开始设计 %s 的界面（%s）", sp.TaskID, where)
				} else {
					text = fmt.Sprintf("我开始给 %s 出原型（%s）", sp.TaskID, where)
				}
			case "integrate":
				f := flowTx{tx: tx, t: &model.Task{ID: sp.TaskID, ProjectID: sp.ProjectID}}
				cardID, _, err := f.unverifiedMergeCard(true)
				if err != nil {
					return err
				}
				if cardID != "" {
					// The merge card already shows the confirmation while integration runs.
					_, err := tx.Exec("DELETE FROM task_waits WHERE task_id=?", sp.TaskID)
					return err
				}
				text = fmt.Sprintf("我开始把 %s 合并到 %s（在 %s 上）", sp.TaskID, c.target, spaceName)
			case "resolve":
				text = fmt.Sprintf("我开始解决 %s 的合并冲突（%s）", sp.TaskID, where)
			case "sync":
				text = fmt.Sprintf("我开始把最新的 %s 合进 %s（在 %s 上）", c.target, sp.TaskID, spaceName)
			case "knowledge":
				text = fmt.Sprintf("我开始把 %s 的知识写进仓库（在 %s 上）", sp.TaskID, spaceName)
			case "investigate":
				text = fmt.Sprintf("我开始调查 %s（%s）", sp.TaskID, where)
			}
			if sp.Attempt > 1 {
				text += fmt.Sprintf("，这是第 %d 次尝试", sp.Attempt)
			}
			line := chatLine{Text: text, TaskID: sp.TaskID}
			if c.kind == "dev" {
				line.DevRunID = sp.RunID
			}
			return announceStart(tx, now, sp.ProjectID, botAuthor(c.botID), line)
		}
		return nil
	})
	switch {
	case err != nil:
		outcome.end(err)
		spec = nil
	default:
		outcome.result(trace.holdResult)
	}
	if ctx.Err() == nil {
		s.noteNext(spaceID, err)
	}
	return spec, err
}

type devSession struct {
	id, run, engine string
	cost            float64 // the session's cumulative cost so far
}

// previousDevSession is the engine session of the task's latest finished dev run by this bot (the session
// ID is kept in the run's result, see RunResult.SessionID), with the engine that actually ran it — the
// bot's fallback engine included. Only the latest dev run counts: an older session misses later work.
func previousDevSession(tx *sql.Tx, taskID, botID string) (devSession, error) {
	return previousSession(tx, taskID, botID, "dev")
}

// previousSession is previousDevSession for any agent run kind (an investigation's follow-up continues
// the investigation's session).
func previousSession(tx *sql.Tx, taskID, botID, kind string) (devSession, error) {
	var session devSession
	var id, key sql.NullString
	err := tx.QueryRow(`SELECT id, json_extract(result,'$.sessionId'), json_extract(spec,'$.engine.key'),
			COALESCE(json_extract(result,'$.sessionCostUSD'), cost, 0)
		FROM runs WHERE task_id=? AND bot_id=? AND kind=? AND state NOT IN ('queued','running','lost','canceled')
			AND coalesce(json_extract(nullif(result,''),'$.timedOut'),0)=0
		ORDER BY created DESC, rowid DESC LIMIT 1`, taskID, botID, kind).Scan(&session.run, &id, &key, &session.cost)
	if errors.Is(err, sql.ErrNoRows) {
		return devSession{}, nil
	}
	if err != nil || id.String == "" || !engine.Resumable(key.String) {
		return devSession{}, err
	}
	session.id, session.engine = id.String, key.String
	return session, nil
}

// engineUsable: key can run on spaceID now for botID, through its own account. A pause scoped to another
// bot does not stop it (T-303).
func engineUsable(tx *sql.Tx, spaceID, key, botID string) bool {
	return key != "" && (botID == "" || botBoundToSpace(tx, botID, spaceID)) &&
		engineAvailable(tx, spaceID, key, botID)
}

func engineAvailable(tx dbq, spaceID, key, botID string) bool {
	if key == "" {
		return false
	}
	if key == engine.APIEngineKey && hasAPIInstances(tx) {
		// T-266: the plain API engine is usable when one of its instances is.
		for _, k := range apiAccountKeys(tx, key) {
			if engineAvailable(tx, spaceID, k, botID) {
				return true
			}
		}
		return false
	}
	if id, ok := apiInstanceIDOf(key); ok && !apiInstanceRunnable(tx, id) {
		return false // deleted, switched off or not set up: takes no work, whatever its account says
	}
	var state, limitBot string
	var used float64
	err := tx.QueryRow("SELECT state, limit_bot, utilization FROM engine_accounts WHERE space_id=? AND engine=?", spaceID, engineLabel(key)).Scan(&state, &limitBot, &used)
	return err == nil && (state == "ok" && used < 1 || (state == "limited" && limitBot != "" && limitBot != botID))
}

// touched: a task's declared areas plus the files its branch changed (JSON columns).
func touched(areas, changed string) []string {
	var a, c []string
	decodeJSON(areas, &a)
	decodeJSON(changed, &c)
	return append(a, c...)
}

func taskCompletion(tx *sql.Tx, projectID string) (map[string]bool, error) {
	done := map[string]bool{}
	rows, err := tx.Query("SELECT id, state='done' FROM tasks WHERE project_id=?", projectID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id string
		var finished bool
		if err := rows.Scan(&id, &finished); err != nil {
			rows.Close()
			return nil, err
		}
		done[id] = finished
	}
	rows.Close()
	return done, rows.Err()
}

// situation gathers what the scheduler needs to know about a project.
func situation(tx *sql.Tx, projectID string, st model.ProjectSettings, now int64) (*flow.Situation, error) {
	sit := &flow.Situation{RunningAreas: map[string][]string{}, HumanWipCap: st.HumanWipCap, Now: now}
	if err := tx.QueryRow("SELECT hotfix_until>? FROM projects WHERE id=?", now, projectID).Scan(&sit.Integrating); err != nil {
		return nil, err
	}
	var err error
	if err := developmentGroups(tx, projectID, sit); err != nil {
		return nil, err
	}
	sit.DoneTasks, err = taskCompletion(tx, projectID)
	if err != nil {
		return nil, err
	}
	rows, err := tx.Query("SELECT r.kind, t.id, t.state, t.areas, t.changed_files FROM runs r JOIN tasks t ON t.id=r.task_id WHERE r.state='running' AND r.cancel=0 AND t.project_id=?", projectID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var kind, id, state, areas, changed string
		rows.Scan(&kind, &id, &state, &areas, &changed)
		if kind == "integrate" && state == "integrating" {
			sit.Integrating = true
			sit.IntegratingTask = id
		}
		if kind == "dev" && state == "developing" {
			sit.RunningAreas[id] = touched(areas, changed)
		}
	}
	rows.Close()
	// Tasks on their way to the target without the person: new work on the same files waits for them.
	// Waiting for the person's merge click (awaiting_merge) would stall the team on the inbox, so those
	// do not count; a conflict with them is the merge queue's to settle.
	// A parked or paused task is not in these states, so it holds nobody up.
	sit.Landing = map[string][]string{}
	// A verification ends in a merge only with auto-merge on, or for a task the merge queue is repairing.
	rows, err = tx.Query(`SELECT id, areas, changed_files FROM tasks
		WHERE project_id=? AND (
			(state='integrating' AND EXISTS (SELECT 1 FROM runs r WHERE r.task_id=tasks.id AND r.kind='integrate' AND r.state IN ('queued','running') AND r.cancel=0))
			OR (state='verifying' AND (? OR merge_repair_at>0) AND EXISTS (SELECT 1 FROM runs r WHERE r.task_id=tasks.id AND r.kind='verify' AND r.state IN ('queued','running') AND r.cancel=0))
		)`, projectID, st.AutoMerge)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id, areas, changed string
		rows.Scan(&id, &areas, &changed)
		// Done developing: what its branch really changed, not the directories it was expected to touch
		// (web/src/pages, web/e2e/regression/ held every other front-end task for hours).
		f := touched("", changed)
		if len(f) == 0 {
			f = touched(areas, "")
		}
		if len(f) > 0 {
			sit.Landing[id] = f
		}
	}
	rows.Close()
	// Conflict repairs in progress: used only to keep a task's own repair run exempt from WIP cap and
	// landing waits. Repairing tasks do not hold the merge lock or occupy the merge queue.
	sit.Repairs = map[string]flow.Repair{}
	rows, err = tx.Query("SELECT id, merge_repair_at, changed_files, conflict_files FROM tasks WHERE project_id=? AND merge_repair_at>0 AND state NOT IN ('done','canceled','parked','paused')", projectID)
	if err != nil {
		return nil, err
	}
	for rows.Next() {
		var id, changed, conflicted string
		var r flow.Repair
		rows.Scan(&id, &r.Since, &changed, &conflicted)
		var a, b []string
		decodeJSON(changed, &a)
		decodeJSON(conflicted, &b)
		r.Files = append(a, b...)
		sit.Repairs[id] = r
	}
	rows.Close()
	var waiting, open int
	tx.QueryRow("SELECT COUNT(*) FROM tasks WHERE project_id=? AND state IN ('awaiting_merge','awaiting_approval') AND NOT "+gateHeld+" AND NOT "+heldForPM, projectID).Scan(&waiting)
	// PM's own questions ("只查询还是建任务？") do not hold up the team's work.
	tx.QueryRow("SELECT COUNT(*) FROM decisions WHERE project_id=? AND state='open' AND COALESCE(kind,'')<>'pm'", projectID).Scan(&open)
	sit.WaitingOnPerson = waiting + open
	return sit, nil
}

// spaceAllowed: verify runs go to the project's verify spaces, then its dev spaces; other runs to its dev
// spaces; with none named, to every space assigned to the project.
// designRunsInCode: a design run works on its task branch (code mode) rather than making an HTML prototype.
// A task that started in one mode stays in it.
func designRunsInCode(tx *sql.Tx, prototypeID, branch string, st model.ProjectSettings) bool {
	prevHTML, prevBranch, _ := prototypeRef(tx, prototypeID)
	return prevBranch != "" || (prevHTML == "" && (branch != "" || st.EffectiveDesignMode() == model.DesignModeCode))
}

// spaceHasFeature reads what the space's program supports from its last hello.
func spaceHasFeature(tx *sql.Tx, spaceID, f string) bool {
	ok, _ := spaceHasFeatureErr(tx, spaceID, f)
	return ok
}

// spaceHasFeatureErr is spaceHasFeature for the dispatch path: a failed read is an error, not "no".
func spaceHasFeatureErr(tx *sql.Tx, spaceID, f string) (bool, error) {
	var raw string
	if err := tx.QueryRow("SELECT detected FROM spaces WHERE id=?", spaceID).Scan(&raw); errors.Is(err, sql.ErrNoRows) {
		return false, nil
	} else if err != nil {
		return false, err
	}
	var d Detected
	decodeJSON(raw, &d)
	return d.HasFeature(f), nil
}

func spaceAllowed(tx *sql.Tx, projectID, spaceID, kind string, st model.ProjectSettings) bool {
	ok, _ := spaceAllowedErr(tx, projectID, spaceID, kind, st)
	return ok
}

// spaceAllowedErr is spaceAllowed for the dispatch path: a failed read is an error, not "not assigned".
func spaceAllowedErr(tx *sql.Tx, projectID, spaceID, kind string, st model.ProjectSettings) (bool, error) {
	if kind == "verify" && len(st.VerifySpaces) > 0 {
		return contains(st.VerifySpaces, spaceID), nil
	}
	if len(st.DevSpaces) > 0 {
		return contains(st.DevSpaces, spaceID), nil
	}
	var n int
	if err := tx.QueryRow("SELECT COUNT(*) FROM space_assignments WHERE project_id=? AND space_id=?", projectID, spaceID).Scan(&n); err != nil {
		return false, err
	}
	return n > 0, nil
}

// spaceCapable: whether the space's program can run this kind of run for the task at all (T-674). nextRun,
// waitReasons and the unclaimed patrol share it, so a plan run waiting for a space with plan-draft says so
// instead of looking startable while every space passes it over. "" means capable.
func spaceCapable(tx *sql.Tx, spaceID, taskID, kind string, designInCode bool) (string, error) {
	if why, err := browserBroken(tx, spaceID, taskID, kind); err != nil || why != "" {
		return why, err
	}
	var feature, why string
	switch {
	case kind == "plan":
		feature, why = FeaturePlan, "空间版本太旧，不能写方案（缺 "+FeaturePlan+"）"
	case kind == "investigate" && taskFlagged(tx, taskID, flagRepro):
		feature, why = FeatureUsecase, "空间版本太旧，不能复现问题（缺 "+FeatureUsecase+"）"
	case kind == "investigate" && taskFlagged(tx, taskID, flagJourney):
		feature, why = FeatureJourney, "空间版本太旧，不能走通整个功能（缺 "+FeatureJourney+"）"
	case kind == "investigate":
		feature, why = FeatureInvestigate, "空间版本太旧，不能做调查"
	case kind == "sync":
		feature, why = FeatureSync, "空间版本太旧，不能同步目标分支"
	case kind == "resolve":
		feature, why = FeatureResolve, "空间版本太旧，不能解决冲突"
	case kind == "design" && designInCode:
		feature, why = FeatureDesignCode, "空间版本太旧，跑不了代码模式的设计"
	default:
		return "", nil
	}
	ok, err := spaceHasFeatureErr(tx, spaceID, feature)
	if err != nil || ok {
		return "", err
	}
	return why, nil
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			return v
		}
	}
	return ""
}

// OutputsRule is the brief line that keeps task outputs out of the project's repository (space/outputs.go):
// the space hands every engine run a directory outside it in CADORA_EVIDENCE_DIR.
const OutputsRule = "- 截图、日志、patch、临时检查脚本这类过程产物不要放进仓库，也不要提交：放到环境变量 CADORA_EVIDENCE_DIR 指向的目录（在仓库外；没有这个变量就用系统临时目录）。说明里提到它们时写文件名就行。\n"

// BrowserRule tells the dev bot how to start a browser for its own checks: with browser.cjs, the launcher the
// verifier uses, which the space puts into CADORA_EVIDENCE_DIR for dev runs (space/browser.go).
const BrowserRule = "- 要用浏览器（Playwright）自查或跑回归时，只用空间自带的 Chromium，和验收同一种启动方式：`const launch = require(process.env.CADORA_EVIDENCE_DIR + '/browser.cjs'); const browser = await launch()`；不要自己找浏览器、不要指定 executablePath/channel。\n"

// devChecksSection lists the task's own checks in the dev brief: verification runs them, and the space
// runs them (with the regression tests) before the dev run hands over.
func devChecksSection(checks []model.Check) string {
	if len(checks) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("## 验收会跑的检查\n")
	for _, c := range checks {
		what := c.Run
		if c.HTTP != nil {
			what = "请求 " + c.HTTP.URL
			if len(c.HTTP.Has) > 0 {
				what += "，返回里要有：" + strings.Join(c.HTTP.Has, "、")
			}
		}
		fmt.Fprintf(&b, "- %s（标准 %s）：%s\n", c.ID, strings.Join(c.Criteria, ","), truncate(what, 300))
	}
	b.WriteString("你交付前，系统会在你的工作区先跑一遍这些检查和回归测试，没过的会交回给你修。" +
		"所以开发中只跑和你改动直接相关的单个检查；不要自己跑整套 e2e 或浏览器测试，也不要留下后台的预览服务或浏览器，它们和别的任务抢同一台机器。\n\n")
	return b.String()
}

// renderBrief is the dev bot's instructions (the Template slot's default; design §7.3, reduced for M2).
// A rework run carries the structured failure report, never the verifier's conversation.
func renderBrief(taskID, title, brief string, criteria []model.Criterion, branch, lastReport string) string {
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
		b.WriteString("某条标准做不到、和别的标准或设计稿矛盾、或者没法检查时，先把能做的做完，在最后的说明里单独写一行「" + DisputeMark + " C2：原因」，PM 会先判断这条标准要不要改。\n\n")
	}
	b.WriteString(regressionBriefSection(taskID, criteria))
	if lastReport != "" {
		b.WriteString("## 上一次被打回的原因\n" + lastReport + "\n\n")
	}
	fmt.Fprintf(&b, `## 工作方式
- 你在仓库的独立工作区里，当前分支是 %s。只在这个分支上工作，不要切换或修改其他分支，不要 push。
- 改完后用清楚的提交信息 git commit（可以多次提交）。
`+OutputsRule+BrowserRule+`- 不要写确认类的话，做完后用两三句话说明改了什么、怎么验证的。
`, branch)
	return b.String()
}

// regressionBriefSection asks for a regression test per kept criterion: where it goes, how it is tagged,
// and how verification judges it (run after the change, and copied onto the target branch, before it).
func regressionBriefSection(taskID string, criteria []model.Criterion) string {
	var keep []model.Criterion
	for _, c := range criteria {
		if c.Keep {
			keep = append(keep, c)
		}
	}
	if len(keep) == 0 {
		return ""
	}
	var b strings.Builder
	b.WriteString("## 要留在仓库里的回归测试\n")
	b.WriteString("下面这几条以后要一直成立，每条都要在仓库里留一个自动化测试，以后的改动都会跑到它：\n")
	for _, c := range keep {
		guard := ""
		if c.Guard {
			guard = "（守护型：改动前本来就成立，测试只要断言这件事不变）"
		}
		fmt.Fprintf(&b, "- %s：%s%s\n", c.ID, c.Text, guard)
	}
	fmt.Fprintf(&b, `- 放在哪、用什么写：看目标分支验收配方（%s）里 regression 一节，文件要放在它列出的位置（match），用它的命令（run）能跑。
- 在测试文件里写一行注释标明对应哪条标准，比如 `+"`// cadora: %s %s`"+`；一个文件可以标多条。
- 验收会在你改动后的代码上跑这些测试（必须通过），再把它们复制到改动前的代码上跑（必须失败，守护型除外）。改动前也能通过的测试说明没测到这次的改动，会被打回；所以要断言这次新增或修好的具体行为，不要只检查页面能打开、函数存在。
- 别的任务留下的、带 cadora: 标注的测试：你这次改了它测的界面或行为，就在同一个改动里更新它，功能没了就删掉，并在说明里写一句；其余的不要动。

`, flow.RecipePath, taskID, keep[0].ID)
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
	cancel, _, err := s.RunEventsSteer(spaceID, runID, evs)
	return cancel, err
}

// RunEventsSteer records a running run's events and answers with whether to stop and what he said to the
// bot since the last report (steer), which the space writes into the engine's input.
func (s *Store) RunEventsSteer(spaceID, runID string, evs []RunEvent) (cancel bool, steer []string, err error) {
	var lines []string
	err = s.write([]string{TopicBots, TopicTasks, TopicSpaces, TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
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
			if e.Kind == "log" || e.Kind == "activity" {
				// Real progress, unlike the heartbeat every batch carries: the patrol's "no progress" clock.
				if _, err := tx.Exec(`INSERT INTO run_progress(run_id,at) VALUES(?,?) ON CONFLICT(run_id) DO UPDATE SET at=excluded.at`, runID, now); err != nil {
					return err
				}
				break
			}
		}
		for _, e := range evs {
			switch e.Kind {
			case "log":
				lines = append(lines, e.Text)
			case "activity":
				act := truncate(e.Text, 40)
				tx.Exec("UPDATE bots SET activity=?, last_seen=? WHERE id=?", act, now, botID)
				tx.Exec("UPDATE runs SET summary=? WHERE id=?", act, runID)
				if err := acceptanceActivity(tx, runID, e.Text); err != nil {
					return err
				}
			case "quota":
				if err := s.quotaEvent(tx, now, spaceID, runID, botID, e); err != nil {
					return err
				}
			case "progress":
				if err := acceptanceProgress(tx, runID, e.Current, e.Total, e.Text); err != nil {
					return err
				}
			case "steer_missed":
				// The run had stopped taking input: what he said goes to the next run instead.
				if err := steerMissed(tx, now, runID, e.Text); err != nil {
					return err
				}
			case "usage":
				tx.Exec("UPDATE runs SET cost=? WHERE id=?", e.CostUSD, runID)
				if e.Utilization > 0 {
					tx.Exec("UPDATE engine_accounts SET utilization=? WHERE space_id=? AND engine=(SELECT engine FROM runs WHERE id=?)", e.Utilization, spaceID, runID)
				}
			}
		}
		if !cancel {
			if steer, err = takeSteers(tx, now, runID); err != nil {
				return err
			}
		}
		return nil
	})
	if err == nil && len(lines) > 0 {
		err = s.appendLog(runID, lines)
	}
	return cancel, steer, err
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
	var record, pmLog, retry string
	err := s.db.QueryRow("SELECT CASE WHEN state='transient' THEN summary ELSE '' END, limit_record, coalesce(json_extract(nullif(result,''),'$.pmLog'),'') FROM runs WHERE id=?", runID).Scan(&retry, &record, &pmLog)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("run", runID)
	}
	if err != nil {
		return nil, err
	}
	raw, err := os.ReadFile(s.logPath(runID))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	lines := []string{}
	if len(raw) > 0 {
		lines = strings.Split(strings.TrimRight(string(raw), "\n"), "\n")
	}
	if retry != "" {
		lines = append(lines, retry)
	}
	if pmLog != "" {
		lines = append(lines, strings.Split(strings.TrimSpace(pmLog), "\n")...)
	}
	if record != "" {
		lines = append(lines, "引擎判定 "+record)
	}
	if len(lines) > last {
		lines = lines[len(lines)-last:]
	}
	return lines, nil
}

// CancelRun releases the slot and leaves the last step available for an explicit retry.
func (s *Store) CancelRun(runID string) error {
	return s.write([]string{TopicTasks, TopicBots, TopicSpaces, TopicMessages}, func(tx *sql.Tx) error {
		now := s.now()
		var taskID, botID string
		err := tx.QueryRow(`UPDATE runs SET state='canceled', cancel=1, ended=?, summary='已取消'
			WHERE id=? AND state IN ('queued','running') RETURNING task_id, bot_id`, now, runID).Scan(&taskID, &botID)
		if errors.Is(err, sql.ErrNoRows) {
			return fail(409, "STATE", "run %s is not queued or running", runID)
		}
		if err != nil {
			return err
		}
		if err := stopAcceptanceProgress(tx, now, taskID, runID); err != nil {
			return err
		}
		if hasActive(tx, taskID) {
			return nil
		}
		if _, err := tx.Exec(`UPDATE bots SET status='idle', activity='', current_task_id=''
			WHERE id=? AND current_task_id=?`, botID, taskID); err != nil {
			return err
		}
		_, err = tx.Exec(`UPDATE tasks SET state='parked', parked_reason='运行已取消，可重试', updated=?
			WHERE id=? AND state IN ('ready','designing','developing','verifying','integrating')`, now, taskID)
		return err
	})
}

// ---------- finishing ----------

// FinishRun records a space's result and moves the task on according to the flow rules:
// dev → verify → (person confirms, or auto-merge) → integrate → done; failures go back to dev with a
// structured report until the rework cap, then become a decision. Quota suspends; nothing dead-ends.
func (s *Store) FinishRun(spaceID, runID string, r RunResult) error {
	var followUp *explainJob
	defer func() {
		if followUp != nil && s.ExplainFailure != nil {
			go s.explain(*followUp)
		}
	}()
	// after runs once the result is committed: work that takes the store's lock itself (an investigation's
	// proposals become tasks and decisions).
	var after func()
	err := s.write([]string{TopicTasks, TopicMessages, TopicBots, TopicSpaces, TopicInbox}, func(tx *sql.Tx) error {
		state, err := s.ownRun(tx, spaceID, runID)
		if err != nil {
			return err
		}
		if state != "running" {
			return nil // already given up on (lost or canceled); ignore the late report
		}
		now := s.now()
		var kind, taskID, botID, engine string
		var started int64
		var canceled int
		var resetID int64
		var pmLog string
		var transientCount int
		if err := tx.QueryRow(`SELECT kind, task_id, bot_id, started, engine, cancel, quota_reset_id,
			coalesce(json_extract(nullif(result,''),'$.pmLog'),''),coalesce(json_extract(nullif(result,''),'$.transientCount'),0) FROM runs WHERE id=?`, runID).
			Scan(&kind, &taskID, &botID, &started, &engine, &canceled, &resetID, &pmLog, &transientCount); err != nil {
			return err
		}
		if kind == "verify" {
			r.filterScreenshots(tx, runID)
		}
		if kind == "plan" && r.PlanDraft != nil {
			r.Outcome = "succeeded" // the engine produced a draft; the plan validator decides the result
		}
		t, err := taskTx(tx, taskID)
		if err != nil {
			return err
		}
		p, err := projectTx(tx, t.ProjectID)
		if err != nil {
			return err
		}
		var spaceName, runBotName string
		tx.QueryRow("SELECT name FROM spaces WHERE id=?", spaceID).Scan(&spaceName)
		tx.QueryRow("SELECT name FROM bots WHERE id=?", botID).Scan(&runBotName)
		minutes := int((now - started + 59_999) / 60_000)
		devTimeout := kind == "dev" && (r.TimedOut || (r.Outcome == "failed" && legacyDevTimeout.MatchString(r.Summary)))
		if devTimeout {
			r.TimedOut = true
		}
		transient := !devTimeout && (agentRun(kind) || kind == "knowledge" || kind == "resolve") && classifyFailure(&r)
		transient = transient || mergeNetworkFailure(kind, r)
		outcome := map[string]string{"succeeded": "succeeded", "failed": "failed", "quota": "suspended"}[r.Outcome]
		if outcome == "" {
			return fail(400, "INVALID", "outcome must be succeeded, failed or quota")
		}
		// Preserve PM records written before dispatch. Workers cannot set this field.
		result := encodeJSON(struct {
			RunResult
			PMLog string `json:"pmLog,omitempty"`
		}{r, pmLog})
		summary := truncate(r.Summary, 300)
		if canceled != 0 || runTaskStates[kind] != t.State || (t.Kind == "design" && kind != "design") {
			// The person stopped the task while this run was going: record the run, but the flow stays put
			// (a late result must not send a paused or canceled task back into work).
			tx.Exec("UPDATE runs SET state='canceled', ended=?, minutes=?, summary=?, result=?, cost=? WHERE id=?", now, minutes, summary, result, r.CostUSD, runID)
			if botID != "" {
				tx.Exec("UPDATE bots SET status='idle', activity='', current_task_id='' WHERE id=? AND current_task_id=?", botID, taskID)
			}
			if kind == "verify" {
				if err := stopAcceptanceProgress(tx, now, taskID, runID); err != nil {
					return err
				}
			}
			return nil
		}
		runSummary := summary
		if r.PreviewFailure != nil {
			runSummary += "\n" + r.PreviewFailure.text()
		}
		if _, err := tx.Exec("UPDATE runs SET state=?, ended=?, minutes=?, summary=?, result=?, cost=? WHERE id=?", outcome, now, minutes, runSummary, result, r.CostUSD, runID); err != nil {
			return err
		}
		// Statistics never decide the run: a failed write is undone and logged, the result still counts.
		bestEffort(tx, "用量 "+runID, func() error {
			if err := recordUsage(tx, s.day(now), now, t.ProjectID, botID, runID, "run", engine, r.TokenUsage, r.CostUSD, (now-started)/1000); err != nil {
				return err
			}
			if kind == "dev" || kind == "design" || kind == "knowledge" || kind == "resolve" || kind == "investigate" {
				return recordQuotaUsage(tx, now, t.ProjectID, botID, spaceID, runID, engine, r)
			}
			return nil
		})
		if botID != "" {
			if _, err := tx.Exec("UPDATE bots SET status='idle', activity='', last_seen=?, cost_today=cost_today+? WHERE id=?", now, r.CostUSD, botID); err != nil {
				return err
			}
		}
		group := "group:" + t.ProjectID
		f := &flowTx{s: s, tx: tx, now: now, t: t, p: p, by: botAuthor(botID)}
		if (kind == "dev" && r.Commits == 0 && !r.Pushed) || kind == "verify" || kind == "integrate" {
			// A task whose work lives in its sub-tasks (nothing pushed of its own) does not go on to
			// verification or a merge, and a missing branch is no failure for it: it becomes a container.
			if ok, err := adoptAsContainer(tx, now, taskID); err != nil || ok {
				if err != nil {
					return err
				}
				return f.say("pm", adoptLine(taskID))
			}
		}

		agent := agentRun(kind)
		stepState := map[string]string{"dev": "ready", "design": "designing", "investigate": "ready", "plan": "ready"}[kind]
		if transient {
			return f.retryTransient(runID, kind, botID, summary, r.EngineFailure, transientCount)
		}
		if detail := envFailureOf(kind, r.Outcome, r); detail != "" && !devTimeout && outcome != "suspended" && transientCount < EnvRetries {
			return f.retryEnv(runID, kind, botID, spaceID, detail, transientCount)
		}
		// The project's preview stopped the design, not the engine: a missing service or file, or a failed start.
		previewStop := kind == "design" && outcome == "failed" && (r.PreviewFailure != nil || (r.NoRetry && r.EngineFailure == ""))
		if agent && outcome != "suspended" && !devTimeout && !previewStop {
			// Only unexplained fast failures contribute to the local pause counter.
			quick := outcome == "failed" && r.Commits == 0 && r.Gate == nil && now-started < QuickFailure.Milliseconds()
			if why, err := s.noteEngineResult(tx, spaceID, engine, botID, runID, quick, r.Summary); err != nil {
				return err
			} else if why != "" {
				// The engine is to blame, not the task: queue the step again (another bot of the pool, or the
				// fallback engine) without counting it as a rework.
				if err := queueRun(tx, now, taskID, kind, botID, 1); err != nil {
					return err
				}
				tx.Exec("UPDATE tasks SET state=?, parked_reason=?, updated=? WHERE id=?", stepState, truncate(why, 120), now, taskID)
				return f.say(f.by, chatLine{Text: fmt.Sprintf("我这边的引擎暂时用不了，%s 先放回队列，换池里别的 bot 或备用引擎接着做", taskID), Detail: why})
			}
		}

		if outcome == "suspended" {
			record := limitRecord{RunID: runID, SpaceID: spaceID, BotID: botID, Engine: engine, CheckedAt: now, ResetAt: r.ResetAt, RetryAt: r.ResetAt}
			if r.Quota != nil {
				record.QuotaReport = *r.Quota
			}
			if record.Source == "" {
				record.Source = "engine"
			}
			if record.Raw == "" && record.RawEvent == "" {
				record.Raw = r.Summary
			}
			if apiManualSource(record.Source) {
				// Invalid key, empty balance: retrying cannot help. Stop here until a person acts (a new key in
				// Settings, lifting the limit, or going back to the CLI) — never an endless retry loop.
				record.RetryAt, record.ResetAt = now+apiManualPause.Milliseconds(), 0
				r.ResetAt = 0
			} else if record.RetryAt <= now {
				record.RetryAt = now + time.Hour.Milliseconds()
			}
			if err := record.save(tx); err != nil {
				return err
			}
			// The bot's other waiting tasks that have not started go to another bot now (T-158).
			if err := s.quotaTriage(tx, now); err != nil {
				return err
			}
			if kind == "resolve" {
				// The engine is out, not the task: the task's own bot takes the conflict. Not resumed by the
				// sweep when the quota comes back: the dev run carries on.
				tx.Exec("UPDATE runs SET state='canceled' WHERE id=?", runID)
				return f.finishResolve(outcome, r, runBotName)
			}
			reason := engine + " " + s.limitHint(record.reason(), record.RetryAt, r.ResetAt > now) + "，可用后自动续跑"
			notice := s.limitNotice(taskID, spaceID, spaceName, engine, record.Source, record.RetryAt, r.ResetAt > now)
			notice.line.Quota = record.chatCard(taskID)
			notice.line.Detail = "判定依据：" + reason + "\n原始记录：" + firstNonEmpty(record.Raw, record.RawEvent, r.Summary)
			if resetID != 0 {
				detail := firstNonEmpty(record.Raw, record.RawEvent, r.Summary)
				summary := fmt.Sprintf("%s 额度不足，详见 %s 日志：%s", engine, runID, truncate(detail, 220))
				if _, err := tx.Exec("UPDATE runs SET state='failed',summary=? WHERE id=?", summary, runID); err != nil {
					return err
				}
				if _, err := tx.Exec("UPDATE tasks SET state='parked',parked_reason=?,updated=? WHERE id=?", summary, now, taskID); err != nil {
					return err
				}
				return notice.post(tx, now, t.ProjectID, f.by)
			}
			started, _ := taskStarted(tx, taskID)
			if agent && !started && t.Kind != "parent" {
				// Not started (T-158): another bot that takes its size and can run now takes it, pinned or not,
				// without waiting for the quota. The run keeps why (quotaHandOver).
				if hold, held := botQuotaHold(tx, t.ProjectID, botID, kind); held {
					if to, ok := pickStandIn(tx, t.ProjectID, kind, t.Size, botID); ok {
						return s.quotaHandOver(tx, now, t.ProjectID, taskID, kind, runID, botID, hold, to)
					}
				}
			}
			if agent && !started && t.Kind != "parent" && !t.BotPinned && !f.repairing() {
				// No stand-in for the size: PM self-healing may still find a bot on another engine (T-155).
				handled, err := s.takeOverQuota(tx, now, taskID, runID, kind, botID, reason)
				if err != nil || handled {
					return err
				}
			}
			if started {
				// Started: the task stays with this bot, its session and work directory; it carries on here
				// once the quota is back.
				reason = engine + " " + s.limitHint(record.reason(), record.RetryAt, r.ResetAt > now) + "，已开工，额度恢复后由 " + firstNonEmpty(runBotName, "原 bot") + " 接着做"
			}
			tx.Exec("UPDATE tasks SET state='parked', parked_reason=?, updated=? WHERE id=?", reason, now, taskID)
			tx.Exec("UPDATE bots SET status='stuck', activity=? WHERE id=?", engine+" 受限，等待重试", botID)
			return notice.post(tx, now, t.ProjectID, f.by)
		}

		if repeatStopSteps[kind] && (outcome == "failed" || kind == "plan" && r.PlanDraft == nil) {
			// The engine refused a tool it needed: the same run would be refused again (repeat_stop.go).
			if stop, err := f.toolBlocked(r.Summary); stop || err != nil {
				return err
			}
		}
		switch kind {
		case "investigate":
			return f.finishInvestigation(runID, outcome, r, botID, summary, &after)
		case "plan":
			if outcome == "succeeded" {
				// The model and effort it ran with: the bot's large rung (RunTier), or the engine's default.
				var raw string
				tx.QueryRow("SELECT tiers FROM bots WHERE id=?", botID).Scan(&raw)
				var tiers map[string]model.ModelTier
				decodeJSON(raw, &tiers)
				return f.recordPlan(runID, botID, r, firstNonEmpty(r.TokenUsage.Model, tiers["large"].Model), tiers["large"].Effort, &after)
			}
			var repairing bool
			if err := tx.QueryRow("SELECT EXISTS (SELECT 1 FROM plan_repairs WHERE task_id=?)", taskID).Scan(&repairing); err != nil {
				return err
			}
			if repairing {
				return f.recordPlan(runID, botID, r, "", "", &after)
			}
			if _, err := insertMessage(tx, now, group, "bot:"+botID, "result", map[string]any{"taskId": taskID, "phase": "result", "outcome": "fail", "headline": "方案没写出来", "detail": summary}); err != nil {
				return err
			}
			if r.NoRetry {
				return f.park(summary, "plan_failed")
			}
			return f.rework("方案没写出来："+summary, "plan")
		case "resolve":
			return f.finishResolve(outcome, r, runBotName)
		case "sync":
			return f.finishSync(outcome, r, summary)
		case "design":
			if outcome == "succeeded" && (r.PrototypeArtifact != "" || (r.Branch != "" && r.HeadSHA != "")) {
				if r.PrototypeArtifact != "" && len(r.DomIssues) > 0 && f.domReturns() < MaxDomReturns {
					return f.returnPrototypeForDom(runID, botID, r)
				}
				return f.recordPrototype(runID, botID, r)
			}
			if r.NoRetry {
				if _, err := insertMessage(tx, now, group, "bot:"+botID, "result", map[string]any{"taskId": taskID, "phase": "result", "outcome": "fail", "headline": "设计没能运行", "detail": summary}); err != nil {
					return err
				}
				return f.park(summary, "design_failed")
			}
			detail := summary
			if r.PreviewFailure != nil {
				detail += r.PreviewFailure.markdown()
			}
			if _, err := insertMessage(tx, now, group, "bot:"+botID, "result", map[string]any{"taskId": taskID, "phase": "result", "outcome": "fail", "headline": "原型没做出来", "detail": detail}); err != nil {
				return err
			}
			return f.rework("原型没做出来："+detail, "design")
		case "dev":
			if devTimeout {
				return f.requeueDevTimeout(runID, botID, r, summary)
			}
			if r.Gate != nil && !r.Gate.Passed {
				return f.gateBlocked(runID, botID, *r.Gate, r.Summary)
			}
			if outcome == "succeeded" && r.Gate == nil && r.NoBranch {
				// Spaces from before the completion check: same stop, built from what they reported.
				g := DevGate{Branch: t.Branch, Target: firstNonEmpty(t.TargetBranch, p.TargetBranch), NewCommits: r.Commits}
				g.Evaluate()
				return f.gateBlocked(runID, botID, g, r.Summary)
			}
			if outcome == "failed" && r.NoRetry && r.EngineFailure != "" {
				// The model API stopped the run (unreachable, settings incomplete): the same run would hit the
				// same wall, so the task stops where it is with the cause and the way out, no rework round.
				return f.parkEngineFailure(runID, botID, r.EngineFailure, summary)
			}
			if outcome == "failed" {
				tx.Exec("UPDATE tasks SET state='ready', parked_reason=?, updated=? WHERE id=?", "上次开发没完成："+truncate(summary, 60), now, taskID)
				failure := map[string]any{"taskId": taskID, "phase": "result", "outcome": "fail", "headline": "开发没完成", "detail": summary}
				if back, _ := flow.Rework(t.ReworkCount, p.Settings.ReworkCap); !back && !f.repairing() {
					failure["development"] = map[string]any{"state": "stopped", "runId": runID, "reason": "已达打回上限", "canSubmit": true}
					failure["headline"] = "我没能完成开发，等你决定下一步。"
				}
				if _, err := insertMessage(tx, now, group, "bot:"+botID, "result", failure); err != nil {
					return err
				}
				if f.repairing() {
					return f.repairFailed("开发没有完成：" + summary)
				}
				// Treat it like a failed check: retry with the reason, or ask the person once the cap is hit.
				return f.rework("开发没有完成："+summary, "dev")
			}
			if len(r.BranchFiles) > 0 {
				tx.Exec("UPDATE tasks SET changed_files=? WHERE id=?", encodeJSON(r.BranchFiles), taskID)
			}
			if r.SelfCheckDispute != "" && !f.triaged() && !f.repairing() {
				// The dev bot disputes a check its self-check still fails (selfcheck.go): verification would
				// fail on it again, so PM decides first — fix the check, or send it back (3c).
				tx.Exec("UPDATE tasks SET summary=?, updated=? WHERE id=?", summary, now, taskID)
				body := map[string]any{"taskId": taskID, "phase": "result", "outcome": "info", "headline": "开发 bot 对自检没过的检查提了异议", "detail": summary}
				if _, err := insertMessage(tx, now, group, "bot:"+botID, "result", body); err != nil {
					return err
				}
				return f.triageWhy("交付前自检没过的检查：\n"+r.SelfCheckDispute, "开发 bot 对自检没过的检查提了异议")
			}
			headline := fmt.Sprintf("已提交 %d 个文件", r.FilesChanged)
			if r.Commits == 0 {
				headline = "没有新的改动"
			}
			body := map[string]any{"taskId": taskID, "phase": "result", "outcome": "info", "headline": headline, "detail": summary}
			tx.Exec("UPDATE tasks SET state='verifying', summary=?, parked_reason='', updated=? WHERE id=?", summary, now, taskID)
			verifier, err := f.queueVerify()
			if err != nil {
				return err
			}
			if r.Commits > 0 {
				url := CommitWebURL(p.Repo, r.HeadSHA)
				if r.Commits > 1 && r.BaseSHA != "" && url != "" {
					url = strings.TrimSuffix(url, "/commit/"+r.HeadSHA) + "/compare/" + r.BaseSHA + "..." + r.HeadSHA
				}
				commit := map[string]any{"count": r.FilesChanged, "branch": t.Branch, "sha": r.HeadSHA, "base": r.BaseSHA, "url": url}
				if len(r.Files) > 0 {
					commit["files"] = r.Files
				}
				if verifier != "" {
					commit["verifierId"] = verifier
					commit["verifierLabel"] = botName(tx, verifier)
					body["mentions"] = mentionsOf(tx, []string{verifier})
				}
				body["commit"] = commit
			}
			if _, err := insertMessage(tx, now, group, "bot:"+botID, "result", body); err != nil {
				return err
			}
			return f.say(f.by, chatLine{Text: fmt.Sprintf("%s 写完了，%s 帮忙看一眼", taskID, at(tx, verifier, "交给验收")), Mentions: []string{verifier}})

		case "verify":
			// Older spaces report a missing task branch only in words.
			if outcome == "failed" {
				if err := endAcceptance(tx, now, t.ProjectID, taskID, runID, botID, summary); err != nil {
					return err
				}
			}
			if outcome == "failed" && (r.NoBranch || r.NoCommits || strings.Contains(summary, "开发还没推送过")) {
				return f.backToDev(summary, "precheck")
			}
			if outcome == "failed" {
				// The verification itself could not run (setup broke): that is not the code's fault.
				return f.park(summary, "verify_failed")
			}
			prevAcc := loadAcceptance(tx, taskID)
			if hasFlag(t, flagRecheck) {
				// Criteria passed last round were not judged again (recheck.go): their verdicts carry over.
				r.Checks = append(r.Checks, reusedResults(t.Criteria)...)
				if err := removeFlag(tx, taskID, flagRecheck); err != nil {
					return err
				}
			}
			if err := recordUsecase(tx, taskID, r.Usecase); err != nil {
				return err
			}
			v := flow.Judge(t.Criteria, r.Checks, r.NoRecipe)
			if r.OwnRecipe != "" {
				v.Debts = append(v.Debts, r.OwnRecipe+"，这次按任务自己改的配方验收，请看一眼配方再合并")
				v.Summary += "；按任务自己改的配方验收，合并要你确认"
			}
			acc := buildAcceptance(t, runID, started, now, r.Checks, v)
			var prevMsgID string
			if prevAcc != nil && prevAcc.RunID == runID {
				acc.SpaceName = prevAcc.SpaceName
				prevMsgID = prevAcc.MessageID
			}
			if acc.SpaceName == "" {
				acc.SpaceName = spaceName
			}
			syncing := f.syncing()
			// Unverified criteria wait for the person; a trusted category merges on its own (store/trust.go).
			acc.AutoMerge = v.Verified() && (p.Settings.AutoMerge || trustedMerge(p.Settings, f.t, v)) && !f.repairing() && r.OwnRecipe == ""
			if !v.Passed && len(v.Env) == 0 && !syncing && !f.repairing() {
				// It goes back to its dev bot (or to the person at the rework cap): say which round this is.
				back, _ := flow.Rework(t.ReworkCount, p.Settings.ReworkCap)
				acc.ReworkCount, acc.BotID, acc.Escalated = t.ReworkCount+1, t.BotID, !back
				tx.QueryRow("SELECT name FROM bots WHERE id=?", t.BotID).Scan(&acc.BotName)
			}
			for _, c := range r.Checks {
				crit := ""
				if len(c.Criteria) > 0 {
					crit = strings.Join(c.Criteria, ",")
				}
				tx.Exec("INSERT INTO check_results(run_id,check_id,criterion_id,status,summary,artifact_ids) VALUES(?,?,?,?,?,'[]')", runID, c.ID, crit, c.Status, truncate(firstNonEmpty(c.Summary, c.Output), 300))
			}
			tx.Exec("UPDATE tasks SET criteria=?, summary=?, updated=? WHERE id=?", encodeJSON(v.Criteria), v.Summary, now, taskID)
			for _, d := range v.Debts {
				if err := f.debt(d); err != nil {
					return err
				}
			}
			if err := f.reportGaps(v.Gaps); err != nil {
				return err
			}
			outcomeTone := "pass"
			if !v.Passed {
				outcomeTone = "fail"
			}
			author := "system"
			if botID != "" {
				author = "bot:" + botID
			}
			evidence := []map[string]string{}
			for _, sh := range r.Screenshots {
				if sh.ArtifactID != "" {
					label := fmt.Sprintf("%s · %dpx", sh.Name, sh.Viewport)
					if sh.Viewport == 0 {
						label = sh.Name // the AI verify bot's evidence
					}
					image := map[string]string{"kind": "screenshot", "label": label, "artifactId": sh.ArtifactID, "viewport": fmt.Sprint(sh.Viewport)}
					if sh.Comparison == "before" || sh.Comparison == "after" {
						image["comparison"] = sh.Comparison
					}
					evidence = append(evidence, image)
				}
			}
			if r.ScreenshotIssue != "" {
				evidence = append(evidence, map[string]string{"kind": "screenshotIssue", "label": r.ScreenshotIssue})
			}
			evidence = append(evidence, map[string]string{"kind": "checks", "label": "检查结果"})
			body := map[string]any{"taskId": taskID, "phase": "result", "outcome": outcomeTone, "headline": v.Summary, "evidence": evidence, "acceptanceResult": acc}
			if v.Verified() && !acc.AutoMerge && !f.repairing() {
				body["taskTitle"] = t.Title
				body["actions"] = []map[string]any{{"id": "merge", "label": "确认并合并", "primary": true}}
			}
			// Freeze this run's verdict. Later rework must not change historical cards.
			if v.Verified() && !r.NoRecipe && len(r.Checks) > 0 && len(v.Criteria) > 0 {
				checks := slices.Clone(r.Checks)
				for i := range checks {
					checks[i].Output = ""
				}
				body["acceptance"] = map[string]any{"runId": runID, "criteria": v.Criteria, "checks": checks}
			}
			card, err := replaceAcceptanceCard(tx, now, group, author, prevMsgID, body)
			if err != nil {
				return err
			}
			acc.MessageID = card.ID
			if err := saveAcceptance(tx, taskID, &acc); err != nil {
				return err
			}
			if syncing {
				f.endSync()
			}
			if !v.Passed {
				followUp = &explainJob{ProjectID: t.ProjectID, MessageID: card.ID, Report: v.Report}
				if len(v.Env) > 0 {
					// A dev round cannot fix verification infrastructure, including during merge repairs.
					return f.park("验收环境或检查脚本出了问题，这一轮的结果不可信：\n"+strings.Join(v.Env, "\n")+"\n\n完整报告：\n"+v.Report, "verify_env")
				}
				if syncing && !f.repairing() {
					return f.handBackConflict("有人在任务流程外推送了 "+f.target()+"，同步后检查没有通过。\n"+v.Report, "同步检查问题", nil, false)
				}
				if f.repairing() {
					return f.repairFailed(v.Report)
				}
				if why := disputedFails(t.Summary, v.Criteria, r.Checks); why != "" && !f.triaged() {
					// The dev bot said this criterion cannot be met: PM decides before another round (3c).
					return f.triageWhy(v.Report+"\n\n开发 bot 的异议：\n"+why, "开发 bot 对没过的标准提了异议")
				}
				if rep := repeatedFails(t.Criteria, v.Criteria); len(rep) > 0 && !f.triaged() {
					// The same criterion failed twice in a row: PM decides before another round (triage.go).
					return f.triage(v.Report, rep)
				}
				return f.rework(v.Report, "verify", tallyOf(&acc).String())
			}
			if f.repairing() {
				// Repaired after a merge conflict: the person let it merge already.
				tx.Exec("UPDATE tasks SET state='integrating', updated=? WHERE id=?", now, taskID)
				if err := queueRun(tx, now, taskID, "integrate", "", 1); err != nil {
					return err
				}
				return f.say(f.by, chatLine{Text: taskID + " 冲突解完重新验过了，准备合并"})
			}
			if acc.AutoMerge {
				tx.Exec("UPDATE tasks SET state='integrating', updated=? WHERE id=?", now, taskID)
				return queueRun(tx, now, taskID, "integrate", "", 1)
			}
			tx.Exec("UPDATE tasks SET state='awaiting_merge', updated=? WHERE id=?", now, taskID)
			heldForSignOff := v.Verified() && pmSignsMerges(p.Settings) && r.OwnRecipe == ""
			headline := fmt.Sprintf("%s %s 已验收通过，等你合并", taskID, t.Title)
			if !v.Verified() {
				headline = t.Title + " 存在未覆盖的验收项，已暂缓自动合并"
			}
			mergeBody := map[string]any{"taskId": taskID, "phase": "result", "outcome": "pass",
				"unverified": len(v.Unverified),
				"headline":   headline, "detail": v.Summary,
				"evidence": evidence,
				"actions":  []map[string]any{{"id": "back", "label": "打回"}, {"id": "merge", "label": "合并", "primary": true}}}
			mergeConversation := "pm:" + t.ProjectID
			if !v.Verified() {
				mergeBody[unverifiedMergeKey] = buildUnverifiedMerge(t, &acc, v.Criteria)
				mergeBody["taskTitle"] = t.Title
				mergeBody["acceptanceResult"] = acc
				mergeConversation = group
			}
			if heldForSignOff {
				// PM signs it first (merge_signoff.go); the card goes to him only if PM does not.
				return holdMergeForPM(tx, now, taskID, mergeBody)
			}
			_, err = insertMessage(tx, now, mergeConversation, "pm", "result", mergeBody)
			return err

		case "knowledge":
			if outcome != "succeeded" || r.Commits == 0 {
				return f.park(summary, "knowledge_failed")
			}
			// The person approved the content already: merge it without a verification round.
			tx.Exec("UPDATE tasks SET state='integrating', summary=?, updated=? WHERE id=?", summary, now, taskID)
			return queueRun(tx, now, taskID, "integrate", "", 1)

		case "integrate":
			switch {
			case r.NoBranch:
				return f.backToDev(summary, "precheck")
			case r.Merged:
				var prevParentKind, prevParentState string
				if t.ParentID != "" {
					tx.QueryRow("SELECT kind, state FROM tasks WHERE id=?", t.ParentID).Scan(&prevParentKind, &prevParentState)
				}
				markKnowledgeStale(tx, t.ProjectID)
				rememberHead(tx, t.ProjectID, r.MergeSHA, s.now()) // the flow's own push, not one from outside
				target := firstNonEmpty(t.TargetBranch, p.TargetBranch)
				cardUpdated, err := f.finishUnverifiedMerge(r.MergeSHA, target, r.AlreadyIncluded)
				if err != nil {
					return err
				}
				endRepair(tx, taskID)
				tx.Exec("UPDATE tasks SET state='done', parked_reason='', updated=? WHERE id=?", now, taskID)
				if !r.AlreadyIncluded {
					if err := acceptanceMerged(tx, taskID, r.MergeSHA, target); err != nil {
						return err
					}
				}
				line := chatLine{Text: fmt.Sprintf("我把 %s 合并到 %s 了", taskID, target)}
				line.Status = statusUpdate{statusMilestone, "合并成功"}
				if t.Kind == "knowledge" {
					line.Status.summary = "知识写入成功"
				}
				if r.AlreadyIncluded {
					line.Text = fmt.Sprintf("我确认 %s 已包含 %s 的全部改动，无需再合并", target, taskID)
				} else if r.MergeSHA != "" {
					line.Text += "（" + shortSHA(r.MergeSHA) + "）"
					ref := map[string]any{"kind": "commit", "id": shortSHA(r.MergeSHA), "sha": r.MergeSHA}
					if url := CommitWebURL(p.Repo, r.MergeSHA); url != "" {
						ref["url"] = url
					}
					line.Refs = []map[string]any{ref}
				}
				if len(r.AutoResolved) > 0 {
					line.Text += "，顺手解决了冲突"
					line.Detail = "自动解决的冲突文件：" + strings.Join(r.AutoResolved, "、")
				}
				if !cardUpdated {
					if err := f.say("pm", line); err != nil {
						return err
					}
				}
				again, err := usecaseMerged(tx, now, taskID, r.MergeSHA)
				if err != nil {
					return err
				}
				batchPosted, err := announceBatchMerged(tx, now, t, prevParentKind, prevParentState)
				if err != nil || batchPosted {
					return err
				}
				if t.Kind == "knowledge" {
					// Writing a rule or decision he already approved is bookkeeping: the group chat records
					// it; his chat with PM stays for what needs him or finishes something he asked for.
					return nil
				}
				body := map[string]any{"taskId": taskID, "text": fmt.Sprintf("我把 %s「%s」合并完了。", taskID, t.Title), systemNoticeKey: true}
				if hasFlag(t, flagPMSigned) {
					// He did not click merge: say who did, and how to undo it (merge_signoff.go).
					body["text"] = fmt.Sprintf("我看过验收证据，把 %s「%s」合并了。有问题跟我说「回滚 %s」就行。", taskID, t.Title, taskID)
					delete(body, systemNoticeKey)
					if err := removeFlag(tx, taskID, flagPMSigned); err != nil {
						return err
					}
				}
				if again {
					body["text"] = body["text"].(string) + "我在合并后的代码上再验一次，验过了告诉你。"
				}
				if cardUpdated && !r.AlreadyIncluded {
					line.Status.summary = "确认并合并"
				}
				line.Status.addTo(body)
				_, err = insertMessage(tx, now, "pm:"+t.ProjectID, "pm", "text", body)
				return err
			case outcome == "failed" && r.NoRetry:
				// PM uses the space's full verdict, including paths beyond the short run summary.
				if _, err := tx.Exec("UPDATE tasks SET state='parked', parked_reason=?, updated=? WHERE id=?", r.Summary, now, taskID); err != nil {
					return err
				}
				if ok, err := f.triageEngineering("merge_check", r.Summary); err != nil || ok {
					return err // PM looks first (triage.go)
				}
				return f.mergeCheckCard(r.Summary)
			case r.Conflict:
				return f.handBackConflict(f.conflictReport(r.ConflictFiles), "合并冲突", r.ConflictFiles, true)
			case len(r.Checks) > 0 && outcome == "failed":
				v := flow.Judge(t.Criteria, r.Checks, false)
				return f.repairFailed("合入最新的代码后，合并前检查没有通过。\n" + v.Report)
			default:
				// Most of these pass on another try (the target moved during a direct push, a flaky remote).
				var attempt int
				tx.QueryRow("SELECT attempt FROM runs WHERE id=?", runID).Scan(&attempt)
				if attempt < MaxAttempts {
					if err := queueRun(tx, now, taskID, "integrate", "", attempt+1); err != nil {
						return err
					}
					return f.say("pm", chatLine{Text: fmt.Sprintf("%s 刚刚没合上去，我再试一次", taskID), Detail: summary})
				}
				return f.park(summary, "merge_failed")
			}
		}
		return nil
	})
	if err == nil && after != nil {
		after()
	}
	if err == nil {
		s.signalQueueChange()
	}
	if err == nil {
		// A run ending is the moment a failure, one retry too many or a queue left idle appears: check
		// at once instead of waiting for the next pass (T-154). The check never decides the run's result.
		if _, perr := s.SelfCheck(); perr != nil {
			log.Printf("patrol self-check after %s: %v", runID, perr)
		}
	}
	return err
}

// flowTx carries what the flow steps need inside one transaction.
type flowTx struct {
	s   *Store
	tx  *sql.Tx
	now int64
	t   *model.Task
	p   *model.Project
	// by is who did the step being applied ("bot:<id>"); PM when empty.
	by string
}

// say posts a first-person line about the task in its project group (see chatLine).
func (f *flowTx) say(author string, l chatLine) error {
	if author == "" {
		author = "pm"
	}
	if l.TaskID == "" {
		l.TaskID = f.t.ID
	}
	return say(f.tx, f.now, f.t.ProjectID, author, l)
}

// queueVerify queues the verification and returns the verify bot it goes to ("" when there is none).
func (f *flowTx) queueVerify() (string, error) {
	var verifier string
	f.tx.QueryRow("SELECT id FROM bots WHERE project_id=? AND role='verify' AND enabled=1 AND deleted=0 ORDER BY position LIMIT 1", f.t.ProjectID).Scan(&verifier)
	return verifier, queueRun(f.tx, f.now, f.t.ID, "verify", verifier, 1)
}

// debt records a "let through, look at it later" item once per task and text.
func (f *flowTx) debt(text string) error {
	var n int
	f.tx.QueryRow("SELECT COUNT(*) FROM debts WHERE task_id=? AND text=? AND state='open'", f.t.ID, text).Scan(&n)
	if n > 0 {
		return nil
	}
	id, err := nextFreeID(f.tx, "debt", "DB-", "debts")
	if err != nil {
		return err
	}
	_, err = f.tx.Exec("INSERT INTO debts(id,project_id,task_id,text,state,created) VALUES(?,?,?,?,'open',?)", id, f.t.ProjectID, f.t.ID, f.t.ID+"："+text, f.now)
	return err
}

// rework sends the task back to its dev bot with a report, or — at the rework cap — turns it into a
// decision for the person with a recommended next step.
// tally (verify only) is the short count of failed checks for the hand-back line, e.g. "2/5 项未通过".
func (f *flowTx) rework(report, from string, tally ...string) error {
	if stop, err := f.repeatStop(report, from); stop || err != nil {
		return err
	}
	back, decide := flow.Rework(f.t.ReworkCount, f.p.Settings.ReworkCap)
	count := f.t.ReworkCount + 1
	if back {
		if _, err := f.tx.Exec("UPDATE tasks SET state='ready', rework_count=?, last_report=?, updated=? WHERE id=?", count, report, f.now, f.t.ID); err != nil {
			return err
		}
		if from == "verify" {
			if err := addFlags(f.tx, f.t.ID, flagRecheck); err != nil {
				return err
			}
		}
		if err := queueRun(f.tx, f.now, f.t.ID, initialRunKind(f.t.Kind), f.t.BotID, 1); err != nil {
			return err
		}
		if from == "verify" {
			// The verify bot hands it back to the dev bot itself; the report is folded under its line.
			why := ""
			if len(tally) > 0 && tally[0] != "" {
				why = "（" + tally[0] + "）"
			}
			if err := f.say(f.by, chatLine{Text: fmt.Sprintf("%s 这边没过%s，%s 还得改改（第 %d 次）", f.t.ID, why, at(f.tx, f.t.BotID, "退回开发"), count),
				Detail: report, Mentions: []string{f.t.BotID}}); err != nil {
				return err
			}
		}
		label := map[string]string{"precheck": "验收前复核没过", "verify": "验收没通过", "merge": "合并前发现问题", "dev": "上次没做完", "design": "原型没做出来", "investigate": "调查没做完", "plan": "方案没写出来"}[from]
		_, err := insertMessage(f.tx, f.now, "group:"+f.t.ProjectID, "pm", "dispatch", map[string]any{"to": f.t.BotID, "taskId": f.t.ID, "title": f.t.Title,
			"note": fmt.Sprintf("%s（第 %d 次打回）：%s", label, count, truncate(firstLineOf(report), 120)), "criteria": len(f.t.Criteria), "rework": true})
		return err
	}
	_ = decide
	if from == "verify" && !f.triaged() {
		// PM looks first: a criterion that cannot pass, or an approach that keeps missing (triage.go).
		return f.triage(report, nil)
	}
	if _, err := f.tx.Exec("UPDATE tasks SET state='parked', rework_count=?, last_report=?, parked_reason=?, updated=? WHERE id=?",
		count, report, fmt.Sprintf("打回 %d 次，等你决定", count), f.now, f.t.ID); err != nil {
		return err
	}
	return f.reworkCapCard(count, report)
}

// reworkCapCard asks the person what to do with a task at the rework cap, or one PM's triage could not fix.
func (f *flowTx) reworkCapCard(count int, report string) error {
	text := fmt.Sprintf("%s 停下来了，我查了最近的失败报告和打回记录，已经到 %d 次上限，建议让原来的 bot 带着报告再试两次。", f.t.ID, count)
	if back, _ := flow.Rework(count-1, f.p.Settings.ReworkCap); back {
		text = fmt.Sprintf("%s 的验收连续没过，我看了标准和失败报告，没找到能改的地方，建议让原来的 bot 带着报告再试两次。", f.t.ID)
	}
	return f.escalate("rework_cap", text, summarizeVerificationReport(report), f.t.ID+" 要继续尝试吗？", []model.Option{
		{ID: "continue", Label: "再给 2 次机会", Detail: "让原来的 bot 带着失败报告继续处理", Recommended: true},
		{ID: "cancel", Label: "取消任务", Detail: "先不做了，分支保留"},
	})
}

var failedCheckLineRE = regexp.MustCompile(`^\s*(?:[-*•]\s+)?([A-Za-z0-9_.-]+)\s+未通过\s*[:：]\s*(.*)$`)

// summarizeVerificationReport condenses a raw verification report (which may contain full test output
// or dozens of lint paths) into one short line per failed check for chat notifications.
func summarizeVerificationReport(report string) string {
	stripped := strings.TrimSpace(fencedCodeRE.ReplaceAllString(strings.ReplaceAll(report, "\r\n", "\n"), ""))
	if stripped == "" {
		return ""
	}
	type checkItem struct {
		id    string
		first string
		extra int
	}
	var items []checkItem
	for _, rawLine := range strings.Split(stripped, "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "验收没有通过") || line == "•" {
			continue
		}
		if m := failedCheckLineRE.FindStringSubmatch(line); len(m) == 3 {
			items = append(items, checkItem{id: m[1], first: strings.TrimSpace(m[2])})
			continue
		}
		if len(items) > 0 {
			cur := &items[len(items)-1]
			if cur.first == "" {
				cur.first = line
			} else {
				cur.extra++
			}
		}
	}
	if len(items) == 0 {
		return truncate(stripped, 240)
	}
	const maxItems = 6
	var out []string
	for i, it := range items {
		if i >= maxItems {
			out = append(out, fmt.Sprintf("…等共 %d 项检查未通过", len(items)))
			break
		}
		summary := truncate(it.first, 80)
		if it.extra > 0 {
			summary += fmt.Sprintf("（共 %d 处）", it.extra+1)
		}
		if summary == "" {
			out = append(out, fmt.Sprintf("- %s 未通过", it.id))
		} else {
			out = append(out, fmt.Sprintf("- %s 未通过：%s", it.id, summary))
		}
	}
	return strings.Join(out, "\n")
}

// gateBlocked keeps a task whose dev run failed the completion check (spec cadora/dev-output-gate) in
// development: it does not go to verify or merge, and it does not become a decision either. The space
// already tried one automatic commit-and-push; the dev bot now says in its own words what is wrong and
// asks the person. Retry reruns dev with the check's result as the report.
func (f *flowTx) gateBlocked(runID, botID string, g DevGate, botSummary string) error {
	if g.NewCommits == 0 && g.Dirty == 0 {
		if ok, err := adoptAsContainer(f.tx, f.now, f.t.ID); err != nil || ok {
			if err != nil {
				return err
			}
			return f.say("pm", adoptLine(f.t.ID))
		}
	}
	conclusion := g.Conclusion()
	note := "上一轮你报了完成，但完成前检查没通过：" + conclusion + "。请确认改动都已提交在任务分支上；如果你认为目标分支上已经满足要求，在总结里逐条说明证据。"
	if botSummary != "" {
		note += "\n上一轮你的总结：" + truncate(botSummary, 300)
	}
	if _, err := f.tx.Exec("UPDATE tasks SET state='developing', parked_reason=?, last_report=?, updated=? WHERE id=?",
		truncate("完成前检查没通过："+g.Short(), 120), note, f.now, f.t.ID); err != nil {
		return err
	}
	author := "pm"
	if botID != "" {
		author = "bot:" + botID
	}
	detail := "检查结论：" + conclusion
	if botSummary != "" {
		detail += "\n\n" + truncate(botSummary, 600)
	}
	headline := "我没通过完成前检查，任务先留在进行中。"
	if g.Remedied {
		headline = "我自动补推了一次，完成前检查仍未通过，任务先留在进行中。"
	}
	_, err := insertMessage(f.tx, f.now, "group:"+f.t.ProjectID, author, "result", map[string]any{
		"phase": "result", "outcome": "fail", "development": map[string]any{"state": "stopped", "runId": runID, "reason": g.Short()},
		"headline": headline,
		"to":       "user", "taskId": f.t.ID, "detail": detail,
		"text": fmt.Sprintf("我报了完成，但%s，自动补推了一次也没过，任务先留在进行中，你看怎么处理。", g.Short()),
	})
	return err
}

// backToDev sends a task whose verify or merge found nothing to work on (no task branch on the origin,
// or no commit of its own) straight back to its dev bot: rerunning that step cannot help.
func (f *flowTx) backToDev(summary, from string) error {
	if ok, err := adoptAsContainer(f.tx, f.now, f.t.ID); err != nil || ok {
		if err != nil {
			return err
		}
		return f.say("pm", adoptLine(f.t.ID))
	}
	if summary == "" {
		summary = fmt.Sprintf("任务分支 %s 在远端不存在", f.t.Branch)
	}
	return f.rework(summary+"。请把改动提交在任务分支上，结束时分支要在远端、相对目标分支至少有一个新 commit。", from)
}

// park stops the task in place with a reason and asks the person, recommending a retry.
// parkEngineFailure stops a task whose model API run failed in a way a retry cannot fix by itself (network
// down after a few tries, API engine settings incomplete). The task stays parked with the reason; the task
// page offers the way out (Settings → engines, then retry). The bot says it in one line, the raw report folded.
func (f *flowTx) parkEngineFailure(runID, botID, failure, summary string) error {
	why := map[string]string{
		engine.FailureNetwork: "连不上模型 API",
		engine.FailureConfig:  "API 引擎还没配置完整",
		engine.FailureAuth:    "API Key 无效",
		engine.FailureBalance: "API 余额不足",
		engine.FailureRate:    "API 被限流",
	}[failure]
	if why == "" {
		why = "模型 API 拒绝了这次运行"
	}
	way := "到「设置 → 引擎 → API 引擎」检查后在任务里点重试"
	if failure == engine.FailureNetwork {
		way = "检查网络和 Base URL 后在任务里点重试"
	} else if failure == engine.FailureConfig {
		way = "到「设置 → 引擎 → API 引擎」补上配置后在任务里点重试，这次没有发出请求"
	}
	parked := firstNonEmpty(strings.TrimSpace(summary), why+"："+way)
	if _, err := f.tx.Exec("UPDATE tasks SET state='parked', parked_reason=?, updated=? WHERE id=?", parked, f.now, f.t.ID); err != nil {
		return err
	}
	body := map[string]any{"taskId": f.t.ID, "phase": "result", "outcome": "fail",
		"headline": fmt.Sprintf("%s %s，我先停在这里，%s", f.t.ID, why, way), "detail": summary}
	if runID != "" {
		body["development"] = map[string]any{"state": "stopped", "runId": runID, "reason": why, "canSubmit": true}
	}
	_, err := insertMessage(f.tx, f.now, "group:"+f.t.ProjectID, "bot:"+botID, "result", body)
	return err
}

// parkedWhat starts the parked reason of a step that stopped, by kind.
var parkedWhat = map[string]string{"verify_failed": "验收没能跑起来", "verify_env": "验收环境有问题", "merge_failed": "合并没有完成", stopMergeNetwork: "连续多次连不上 GitHub，合并没有完成", "knowledge_failed": "知识没写进仓库"}

func (f *flowTx) park(reason, kind string) error {
	summary := parkedWhat[kind]
	parked := reason
	if summary != "" {
		parked = summary + "：" + truncate(reason, 80)
	}
	if _, err := f.tx.Exec("UPDATE tasks SET state='parked', parked_reason=?, updated=? WHERE id=?", parked, f.now, f.t.ID); err != nil {
		return err
	}
	if kind == "merge_failed" || kind == stopMergeNetwork || f.stopsGoToPM() {
		// A step that stopped is an engineering problem: PM looks first (triage.go). Without PM (tests
		// driving the flow alone) only a failing merge waits for it; the other stops go to him directly.
		if ok, err := f.triageEngineering(kind, reason); err != nil || ok {
			return err
		}
	}
	return f.parkCard(kind, reason)
}

// mergeCheckCard asks him to deal with a merge check the space will not retry by itself.
func (f *flowTx) mergeCheckCard(reason string) error {
	taskID := f.t.ID
	return f.escalate("merge_failed", "我暂停了 "+taskID+" 的合并，合并前的检查没过，建议交回开发 bot 按报错修好再合。", reason, taskID+" 的合并检查问题怎么处理？", []model.Option{
		{ID: "to_dev", Label: "交回开发修", Detail: "带上报错交回开发 bot，改完重新验收再合并", Recommended: true},
		{ID: "retry", Label: "重新检查", Detail: "代码不动，重新检查任务分支并尝试合并（报错是偶发的时候用）"},
		{ID: "cancel", Label: "取消任务", Detail: "先不做了，分支保留"},
	})
}

// parkCard asks him whether to retry a step that stopped (park).
func (f *flowTx) parkCard(kind, reason string) error {
	var text string
	switch kind {
	case "verify_failed":
		text = " 的验收没跑起来，我查了运行报告，发现验收还没执行就中断了，建议先检查验收环境再重试。"
	case stopJourney:
		text = " 整个功能没走通，修过几轮还是不行，建议先看详情里卡在哪一步，再决定怎么改。"
	case stopRepro:
		text = " 没能把问题复现出来，所以还没开始改。详情里写了照用例做时看到了什么，请你看看是不是这个问题，或者补充怎么才会出现。"
	case stopReproNeeds:
		text = " 要先复现问题，但缺只有你能给的东西（详情里写了缺什么、怎么拿），备好后点重试。"
	case stopJourneyBlocked:
		text = " 走到一半走不下去了，缺的东西要你来给（详情里写了缺什么、在哪里填），备好后点重试。"
	case "verify_env":
		text = " 的验收环境出了问题（浏览器、服务或检查脚本跑不起来），这一轮结果不可信，PM 也没能处理，建议先修好验收环境再重试。"
	case "merge_failed":
		text = fmt.Sprintf(" 还没合进去，我查了合并记录，连续 %d 次都没成功，建议先核对目标分支再重试。", MaxAttempts)
	case stopMergeNetwork:
		text = " 还没合进去，我隔一会儿试一次，连续多次都连不上 GitHub，是网络问题，不是代码的问题，建议先检查空间所在机器的网络再重试。"
	case "knowledge_failed":
		text = " 的知识更新没入库，我查了提交记录，没能确认写入成功，建议核对仓库后重试。"
	case stopRepeat:
		text = " 连续两次因为同一个原因失败，PM 也没能处理，重试多半还是一样，建议先看详情里的原因。"
	case stopToolBlocked:
		text = " 要用的工具被引擎的权限拦住了，PM 也没能处理，重试还会被拦，建议先放开权限或换引擎。"
	case "plan_failed":
		text = " 的技术方案没写出来，PM 也没能处理，建议先看详情里的原因再重试。"
	default:
		text = " 的设计停下来了，我查了运行报告，这次失败不能自动重试，建议先处理报错再重新派工。"
	}
	text = f.t.ID + text
	return f.escalate(kind, text, reason, f.t.ID+" 要重试这一步吗？", []model.Option{
		{ID: "retry", Label: "重试", Detail: "再跑一次这一步", Recommended: true},
		{ID: "cancel", Label: "取消任务", Detail: "先不做了，分支保留"},
	})
}

// Self-healing already posted the group explanation. Use the same task
// fingerprint and recovery path as other PM escalations without posting twice.
func (f *flowTx) decision(kind, question string, opts []model.Option) error {
	var lost bool
	if err := f.tx.QueryRow(`SELECT EXISTS(SELECT 1 FROM runs
		WHERE task_id=? AND state='lost' AND attempt>=?
		AND rowid=(SELECT MAX(rowid) FROM runs WHERE task_id=?))`, f.t.ID, MaxAttempts, f.t.ID).Scan(&lost); err != nil {
		return err
	}
	if lost {
		kind = "lost"
		question = f.t.ID + " 要重新排队吗？"
	}
	for i := range opts {
		if opts[i].ID == "retry" {
			opts[i].Recommended = true
			if lost {
				opts[i].Detail = "建议确认空间在线后重试"
			}
		}
	}
	d := model.Decision{ProjectID: f.t.ProjectID, TaskID: f.t.ID, Kind: kind, Question: question, Options: opts, CreatedAt: f.now}
	return insertDecision(f.tx, &d, "task:"+f.t.ID)
}

func firstLineOf(s string) string {
	for _, l := range strings.Split(s, "\n") {
		if l = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(l), "-")); l != "" && !strings.HasPrefix(l, "验收没有通过") {
			return l
		}
	}
	return strings.TrimSpace(s)
}

func taskTx(tx *sql.Tx, id string) (*model.Task, error) {
	t, err := scanTask(tx.QueryRow("SELECT "+taskReadCols+" FROM tasks WHERE id=?", id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("task", id)
	}
	return &t, err
}

func projectTx(tx *sql.Tx, id string) (*model.Project, error) {
	var p model.Project
	var settings string
	err := tx.QueryRow("SELECT id,name,repo,target_branch,settings FROM projects WHERE id=?", id).Scan(&p.ID, &p.Name, &p.Repo, &p.TargetBranch, &settings)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("project", id)
	}
	decodeJSON(settings, &p.Settings)
	p.Settings.DesignMode = p.Settings.EffectiveDesignMode()
	return &p, err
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
	err := errors.Join(s.sweep(), s.FailStaleAutomationRuns())
	// The dispatch watch runs even when the rest of the tick failed: a broken tick is exactly when
	// dispatch stops, and the person must hear about it (T-171).
	if werr := s.WatchDispatch(); werr != nil {
		err = errors.Join(err, werr)
	}
	return err
}

func (s *Store) sweep() (err error) {
	defer func() { s.diag.noteSweep(s.now(), err) }()
	// T-232: ended runs give their slots back in a transaction of their own, so a failure later in the
	// tick cannot roll the release back and leave finished tasks listed as running.
	// It does not stop the rest of the tick either.
	released := s.releaseEndedRuns()
	defer func() { err = errors.Join(released, err) }()
	err = s.writeNamed("sweep", []string{TopicSpaces, TopicTasks, TopicMessages, TopicBots, TopicInbox}, func(tx *sql.Tx) error {
		now := s.now()
		if _, err := tx.Exec("UPDATE spaces SET state='offline' WHERE state='online' AND last_seen < ?", now-SpaceOfflineAfter.Milliseconds()); err != nil {
			return err
		}
		if _, err := tx.Exec("UPDATE engine_accounts SET "+clearLimit+" WHERE state='limited' AND limited_until <= ?", now); err != nil {
			return err
		}
		// Earlier versions could send a prototype into the dev, verify or merge phase. Keep the
		// run history and let the normal ready-task recovery queue the design step again.
		if _, err := tx.Exec(`UPDATE tasks SET state='ready', parked_reason='', updated=?
			WHERE kind='design' AND state IN ('developing','verifying','integrating')
			AND (SELECT r.kind FROM runs r WHERE r.task_id=tasks.id ORDER BY r.rowid DESC LIMIT 1)<>'design'`, now); err != nil {
			return err
		}
		if _, err := tx.Exec(`UPDATE bots SET status='idle', activity='', current_task_id=''
			WHERE status='working'
			AND EXISTS (SELECT 1 FROM runs r WHERE r.bot_id=bots.id AND r.task_id=bots.current_task_id AND r.state='canceled')
			AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.bot_id=bots.id AND r.task_id=bots.current_task_id AND r.state='running')`); err != nil {
			return err
		}
		// Revalidate each anomaly against the current run before releasing anything.
		rows, err := tx.Query("SELECT id,task_id,kind,heartbeat,started,spec,cancel FROM runs WHERE state='running'")
		if err != nil {
			return err
		}
		type lost struct {
			id, task, reason string
			canceled         bool
		}
		var ls []lost
		for rows.Next() {
			var l lost
			var kind string
			var heartbeat, started int64
			var raw string
			if err := rows.Scan(&l.id, &l.task, &kind, &heartbeat, &started, &raw, &l.canceled); err != nil {
				rows.Close()
				return err
			}
			if now-heartbeat > RunLostAfter.Milliseconds() {
				l.reason = fmt.Sprintf("运行 %s 已 %d 秒没有心跳，超过 %s", l.id, (now-heartbeat)/1000, RunLostAfter)
			} else {
				var sp RunSpec
				decodeJSON(raw, &sp)
				mins := sp.Engine.MaxMinutes
				if mins <= 0 {
					if kind == "dev" {
						mins = DefaultDevTimeoutMinutes
					} else {
						mins = runMinutes("large")
					}
				}
				limit := time.Duration(mins)*time.Minute + RunOvertimeGrace
				if started <= 0 || now-started <= limit.Milliseconds() {
					continue
				}
				l.reason = fmt.Sprintf("运行 %s 已超过执行时限 %d 分钟和宽限期 %s", l.id, mins, RunOvertimeGrace)
			}
			ls = append(ls, l)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		for _, l := range ls {
			if l.canceled {
				if _, err := tx.Exec("UPDATE runs SET state='canceled', ended=?, summary='已取消' WHERE id=?", now, l.id); err != nil {
					return err
				}
				if _, err := tx.Exec("UPDATE bots SET status='idle', activity='', current_task_id='' WHERE id=(SELECT bot_id FROM runs WHERE id=?) AND current_task_id=?", l.id, l.task); err != nil {
					return err
				}
				if err := stopAcceptanceProgress(tx, now, l.task, l.id); err != nil {
					return err
				}
				continue
			}
			if err := s.releaseSlot(tx, now, l.task, l.id, l.reason); err != nil {
				return err
			}
		}
		if err := s.resetDailyCost(tx, now); err != nil {
			return err
		}
		if err := repairReassignedPlans(tx, now); err != nil {
			return err
		}
		if err := s.requeueOrphans(tx, now); err != nil {
			return err
		}
		// Waiting on the person too long: the project's setting decides (wait / do the recommended thing / cancel).
		if err := s.approvalTimeouts(tx, now); err != nil {
			return err
		}
		// Bots out of quota: tasks they have not started go to another bot (T-158).
		if err := s.quotaTriage(tx, now); err != nil {
			return err
		}
		if err := s.orchestrationCheck(tx, now); err != nil {
			return err
		}
		if err := s.trustCheck(tx, now); err != nil {
			return err
		}
		if _, err := resumeQuota(tx, now, "", "", ""); err != nil {
			return err
		}
		return s.repairAssignments(tx, now)
	})
	if err != nil {
		return err
	}
	if err := s.ReportQueueProgress(); err != nil {
		return err
	}
	// The PM patrol: every PatrolEvery, and at once when a watched condition shows up (T-154).
	_, err = s.PatrolTick()
	return err
}

// releaseEndedRuns retires runs whose task already left that run's phase (merged, canceled, requeued):
// the run is over in fact, so its slot is freed and it no longer shows as running anywhere.
func (s *Store) releaseEndedRuns() error {
	return s.writeNamed("sweep.release_ended", []string{TopicSpaces, TopicTasks, TopicMessages, TopicBots}, func(tx *sql.Tx) error {
		now := s.now()
		// Record any occupied slot before retiring incompatible legacy claims.
		if err := s.reportStaleSlots(tx, now); err != nil {
			return err
		}
		rows, err := tx.Query(`SELECT r.id, r.task_id FROM runs r JOIN tasks t ON t.id=r.task_id
			WHERE r.kind='verify' AND r.state IN ('queued','running') AND NOT (` + runnableTaskState + `)`)
		if err != nil {
			return err
		}
		type staleVerify struct{ runID, taskID string }
		var stale []staleVerify
		for rows.Next() {
			var sv staleVerify
			if err := rows.Scan(&sv.runID, &sv.taskID); err != nil {
				rows.Close()
				return err
			}
			stale = append(stale, sv)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return err
		}
		for _, sv := range stale {
			if err := stopAcceptanceProgress(tx, now, sv.taskID, sv.runID); err != nil {
				return err
			}
		}
		_, err = tx.Exec(`UPDATE runs SET state='canceled', cancel=1, ended=?, summary='已取消'
			WHERE id IN (SELECT r.id FROM runs r JOIN tasks t ON t.id=r.task_id
				WHERE r.state IN ('queued','running') AND NOT (`+runnableTaskState+`))`, now)
		return err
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

// RunResultOf returns the recorded RunResult of a finished run.
func (s *Store) RunResultOf(runID string) (*RunResult, error) {
	var raw string
	err := s.db.QueryRow("SELECT result FROM runs WHERE id=?", runID).Scan(&raw)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("run", runID)
	}
	if err != nil {
		return nil, err
	}
	var r RunResult
	if raw != "" {
		if err := json.Unmarshal([]byte(raw), &r); err != nil {
			return nil, err
		}
	}
	return &r, nil
}

// AddBot adds a bot to a project's team. engineKey is the adapter a space runs (claude, codex, script, …).
func (s *Store) AddBot(projectID, role, name, engineKey string) (*model.Bot, error) {
	return s.addBot(projectID, role, name, engineKey, nil)
}

// AddBoundBot adds a bot with an explicit space and engine.
func (s *Store) AddBoundBot(projectID, role, name, spaceID, engineKey string) (*model.Bot, error) {
	return s.addBot(projectID, role, name, engineKey, &spaceID)
}

func (s *Store) addBot(projectID, role, name, engineKey string, spaceID *string) (*model.Bot, error) {
	if !contains([]string{"design", "dev", "verify", "pm", "plan"}, role) {
		return nil, fail(400, "INVALID", "role must be design, dev, verify, plan or pm")
	}
	if err := pmEngineAllowed(role, &engineKey, nil); err != nil {
		return nil, err
	}
	name = strings.TrimSpace(name)
	if name == "" || utf8.RuneCountInString(name) > 16 {
		return nil, fail(400, "INVALID", "name must be 1 to 16 characters")
	}
	label := engineLabel(engineKey)
	if label == engineKey {
		// Not built in: allowed when it is defined in the app or some space runs it as a plugin engine.
		var n int
		s.db.QueryRow("SELECT COUNT(*) FROM engine_accounts WHERE engine=?", engineKey).Scan(&n)
		if _, defined := s.customEngine(engineKey); n == 0 && !defined {
			return nil, fail(400, "INVALID", "unknown engine %s (not defined in Settings and no space reports it)", engineKey)
		}
	}
	if _, err := s.Project(projectID); err != nil {
		return nil, err
	}
	var id string
	err := s.write([]string{TopicBots}, func(tx *sql.Tx) error {
		if err := validateBotEngine(tx, engineKey); err != nil {
			return err
		}
		space, err := botBindingSpace(tx, projectID, engineKey, spaceID, sql.NullString{})
		if err != nil {
			return err
		}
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
		_, err = tx.Exec("INSERT INTO bots("+botCols+",position,engine_space_id) VALUES(?,?,?,?,?,'','','idle','','',0,0,1,?,?,'',?,?)",
			id, projectID, role, name, label, encodeJSON(model.Avatar{Seed: seed, Shape: "round"}), engineKey, pos, space)
		return err
	})
	if err != nil {
		return nil, err
	}
	return s.Bot(id)
}

// ApprovalTimeout is how long a task may wait for the person before the project's timeout setting applies.
var ApprovalTimeout = 24 * time.Hour

func (s *Store) approvalTimeouts(tx *sql.Tx, now int64) error {
	rows, err := tx.Query(`SELECT t.id, t.state, p.settings FROM tasks t JOIN projects p ON p.id=t.project_id
		WHERE t.state='awaiting_merge' AND t.updated < ?`, now-ApprovalTimeout.Milliseconds())
	if err != nil {
		return err
	}
	type waiting struct{ id, state, settings string }
	var ws []waiting
	for rows.Next() {
		var w waiting
		if err := rows.Scan(&w.id, &w.state, &w.settings); err != nil {
			rows.Close()
			return err
		}
		ws = append(ws, w)
	}
	rows.Close()
	for _, w := range ws {
		var st model.ProjectSettings
		decodeJSON(w.settings, &st)
		t, err := taskTx(tx, w.id)
		if err != nil {
			return err
		}
		f := &flowTx{s: s, tx: tx, now: now, t: t}
		switch st.ApprovalTimeout {
		case "recommended":
			tx.Exec("UPDATE tasks SET state='integrating', updated=? WHERE id=?", now, w.id)
			if err := queueRun(tx, now, w.id, "integrate", "", 1); err != nil {
				return err
			}
			if err := f.say("pm", chatLine{Text: fmt.Sprintf("%s 等你超过 %d 小时了，我按项目设置直接合并", w.id, int(ApprovalTimeout.Hours()))}); err != nil {
				return err
			}
		case "cancel":
			if err := cancelActive(tx, now, w.id); err != nil {
				return err
			}
			tx.Exec("UPDATE tasks SET state='canceled', updated=? WHERE id=?", now, w.id)
			if err := f.say("pm", chatLine{Text: fmt.Sprintf("%s 等你超过 %d 小时了，我按项目设置把它取消", w.id, int(ApprovalTimeout.Hours()))}); err != nil {
				return err
			}
		}
	}
	return nil
}

// validChecks gives task checks ids and makes sure each one runs something and names existing criteria.
func validChecks(checks []model.Check, criteria []model.Criterion) ([]model.Check, error) {
	ids := map[string]bool{}
	for _, c := range criteria {
		ids[c.ID] = true
	}
	out := make([]model.Check, 0, len(checks))
	for i, c := range checks {
		if c.ID == "" {
			c.ID = fmt.Sprintf("task-%d", i+1)
		}
		if strings.TrimSpace(c.Run) == "" && (c.HTTP == nil || c.HTTP.URL == "") {
			return nil, fail(400, "INVALID", "check %s needs a run command or an http request", c.ID)
		}
		for _, k := range c.Criteria {
			if !ids[k] {
				return nil, fail(400, "INVALID", "check %s names criterion %s, which the task does not have", c.ID, k)
			}
		}
		out = append(out, c)
	}
	return out, nil
}

// explainJob asks the model to explain a verification failure in plain words. The model only explains:
// whether the task passed was already decided by the checks (design §6.2 step 5).
type explainJob struct {
	ProjectID string
	MessageID string
	Report    string
}

func (s *Store) explain(j explainJob) {
	text := strings.TrimSpace(s.ExplainFailure(j.ProjectID, j.Report))
	if text == "" {
		return
	}
	var raw string
	if s.db.QueryRow("SELECT body FROM messages WHERE id=?", j.MessageID).Scan(&raw) != nil {
		return
	}
	body := map[string]any{}
	decodeJSON(raw, &body)
	body["detail"] = truncate(text, 200)
	s.UpdateMessage(j.MessageID, body)
}

// ---------- artifacts ----------

var artifactName = regexp.MustCompile(`^[A-Za-z0-9._-]{1,80}$`)

var artifactTypes = map[string]string{".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".txt": "text/plain; charset=utf-8", ".log": "text/plain; charset=utf-8", ".md": "text/markdown; charset=utf-8", ".html": "text/html; charset=utf-8", ".gz": "application/gzip"}

// MaxArtifactBytes caps one uploaded file.
const MaxArtifactBytes = 10 << 20

// AddArtifact stores a file a running run produced (screenshots, reports).
func (s *Store) AddArtifact(spaceID, runID, name string, data []byte) (string, error) {
	if !artifactName.MatchString(name) || strings.HasPrefix(name, ".") {
		return "", fail(400, "INVALID", "artifact name may use letters, digits, dot, dash and underscore")
	}
	ext := strings.ToLower(filepath.Ext(name))
	if _, ok := artifactTypes[ext]; !ok {
		return "", fail(400, "INVALID", "artifact type %s is not allowed", ext)
	}
	if len(data) > MaxArtifactBytes {
		return "", fail(413, "TOO_LARGE", "artifact is larger than %d MB", MaxArtifactBytes>>20)
	}
	var id string
	err := s.write(nil, func(tx *sql.Tx) error {
		state, err := s.ownRun(tx, spaceID, runID)
		if err != nil {
			return err
		}
		if state != "running" {
			return fail(409, "STATE", "run %s is not running", runID)
		}
		if id, err = nextFreeID(tx, "artifact", "A-", "artifacts"); err != nil {
			return err
		}
		dir := filepath.Join(s.dataDir(), "artifacts", runID)
		if err := os.MkdirAll(dir, 0o700); err != nil {
			return err
		}
		path := filepath.Join(dir, id+ext)
		if err := os.WriteFile(path, data, 0o600); err != nil {
			return err
		}
		sum := sha256.Sum256(data)
		kind := "file"
		if strings.HasPrefix(artifactTypes[ext], "image/") {
			kind = "screenshot"
		}
		_, err = tx.Exec("INSERT INTO artifacts(id,run_id,kind,name,path,sha256,size,created) VALUES(?,?,?,?,?,?,?,?)", id, runID, kind, name, path, hex.EncodeToString(sum[:]), len(data), s.now())
		return err
	})
	return id, err
}

// Artifact returns where an artifact's file is and how to serve it.
func (s *Store) Artifact(id string) (path, contentType string, err error) {
	var name string
	err = s.db.QueryRow("SELECT path, name FROM artifacts WHERE id=?", id).Scan(&path, &name)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", notFound("artifact", id)
	}
	return path, artifactTypes[strings.ToLower(filepath.Ext(name))], err
}

func (s *Store) dataDir() string {
	if s.DataDir == "" {
		return os.TempDir()
	}
	return s.DataDir
}

// ---------- calibration ----------

// recordCalibration keeps a case where the person overruled verification.
func recordCalibration(tx *sql.Tx, now int64, taskID, verdict string) {
	var report, runID string
	tx.QueryRow("SELECT last_report FROM tasks WHERE id=?", taskID).Scan(&report)
	tx.QueryRow("SELECT id FROM runs WHERE task_id=? AND kind='verify' ORDER BY created DESC, id DESC LIMIT 1", taskID).Scan(&runID)
	tx.Exec("INSERT INTO calibration(task_id,run_id,verdict,report,created) VALUES(?,?,?,?,?)", taskID, runID, verdict, report, now)
}

// CalibrationCount reports how many overrule cases were kept (tests, settings).
func (s *Store) CalibrationCount() int {
	var n int
	s.db.QueryRow("SELECT COUNT(*) FROM calibration").Scan(&n)
	return n
}

// Verification is the latest verify run's outcome for a task, for the task page.
type Verification struct {
	ScreenshotIssue string             `json:"screenshotIssue,omitempty"`
	RunID           string             `json:"runId"`
	At              int64              `json:"at"`
	Checks          []flow.CheckResult `json:"checks"`
	Screenshots     []model.Screenshot `json:"screenshots"`
	// AcceptanceResult is the task's latest structured result (T-328), which may be newer than this run
	// (a verification still running); absent for tasks verified before T-328.
	AcceptanceResult *model.AcceptanceResult `json:"acceptanceResult,omitempty"`
}

// Filter both incoming results and historical cards from older spaces.
func (r *RunResult) filterScreenshots(db queryer, runID string) {
	r.Screenshots = slices.DeleteFunc(r.Screenshots, func(sh model.Screenshot) bool {
		var name string
		err := db.QueryRow("SELECT name FROM artifacts WHERE run_id=? AND id=?", runID, sh.ArtifactID).Scan(&name)
		if err == nil && (strings.HasPrefix(name, "visual-") || strings.HasPrefix(name, "verdict-")) {
			return false
		}
		if r.ScreenshotIssue == "" {
			r.ScreenshotIssue = "未截到改动位置"
		}
		return true
	})
}

// LatestVerification returns the task's most recent finished verify run, or nil.
func (s *Store) LatestVerification(taskID string) (*Verification, error) {
	var v Verification
	var result string
	err := s.db.QueryRow("SELECT id, ended, result FROM runs WHERE task_id=? AND kind='verify' AND state='succeeded' AND rowid>"+criteriaRunCutoff+" ORDER BY ended DESC, id DESC LIMIT 1", taskID).Scan(&v.RunID, &v.At, &result)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var r RunResult
	decodeJSON(result, &r)
	r.filterScreenshots(s.db, v.RunID)
	v.Checks, v.Screenshots, v.ScreenshotIssue = r.Checks, r.Screenshots, r.ScreenshotIssue
	if v.Checks == nil {
		v.Checks = []flow.CheckResult{}
	}
	if v.Screenshots == nil {
		v.Screenshots = []model.Screenshot{}
	}
	for i := range v.Checks {
		v.Checks[i].Output = truncate(v.Checks[i].Output, 1500)
	}
	v.AcceptanceResult = s.readAcceptance(s.db, taskID)
	return &v, nil
}

// NearlyOutOfQuota is the subscription-window use above which a bot switches to its fallback engine early.
const NearlyOutOfQuota = 0.95

func engineUtilization(tx *sql.Tx, spaceID, key string) float64 {
	if key == engine.APIEngineKey && hasAPIInstances(tx) {
		// T-266: the plain API engine is as used as its least used usable instance.
		low, any := 0.0, false
		for _, k := range apiAccountKeys(tx, key) {
			if !engineUsable(tx, spaceID, k, "") {
				continue
			}
			if u := engineUtilization(tx, spaceID, k); !any || u < low {
				low, any = u, true
			}
		}
		return low
	}
	var u float64
	tx.QueryRow("SELECT utilization FROM engine_accounts WHERE space_id=? AND engine=?", spaceID, engineLabel(key)).Scan(&u)
	return u
}

// parkOverRuns stops a task that used its agent runs and asks the person whether to allow more.
func (s *Store) parkOverRuns(tx *sql.Tx, runID, taskID string, used int) error {
	now := s.now()
	tx.Exec("UPDATE runs SET state='canceled', ended=? WHERE id=?", now, runID)
	t, err := taskTx(tx, taskID)
	if err != nil {
		return err
	}
	p, err := projectTx(tx, t.ProjectID)
	if err != nil {
		return err
	}
	f := &flowTx{s: s, tx: tx, now: now, t: t, p: p}
	reason := fmt.Sprintf("已经用了 %d 次开发运行，到了单个任务的上限", used)
	if _, err := tx.Exec("UPDATE tasks SET state='parked', parked_reason=?, updated=? WHERE id=?", reason, now, taskID); err != nil {
		return err
	}
	text := fmt.Sprintf("%s 停下来了，我核对了开发记录，已经用完单个任务的 %d 次运行额度，建议再给 3 次机会。", taskID, used)
	return f.escalate("task_budget", text, reason, taskID+" 还要继续吗？", []model.Option{
		{ID: "more", Label: "再给 3 次", Detail: "继续跑，最多再用 3 次", Recommended: true},
		{ID: "cancel", Label: "取消任务", Detail: "先不做了，分支保留"},
	})
}
