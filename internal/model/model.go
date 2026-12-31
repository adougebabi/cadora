// Package model holds the domain types shared by the store and the API.
// JSON field names match web/src/lib/types.ts.
package model

import (
	"encoding/json"
	"strconv"
	"time"
)

const (
	DesignModeCode      = "code"
	DesignModePrototype = "prototype"
	DesignModeOff       = "off"

	DefaultDevTimeoutMinutes = 60
	MaxDevTimeoutMinutes     = 480
)

type CleanupSettings struct {
	RetainFailedDays *int `json:"retainFailedDays,omitempty"`
}

type ProjectSettings struct {
	Cleanup    CleanupSettings `json:"cleanup"`
	DesignMode string          `json:"designMode"`
	MergeMode  string          `json:"mergeMode"`
	AutoMerge  bool            `json:"autoMerge"`
	// MergeApprover: who signs a verified task's merge. "" or "pm": PM looks at the evidence and merges it
	// (he hears afterwards and can have it rolled back); "me": it waits for his merge click.
	MergeApprover     string  `json:"mergeApprover"`
	ReworkCap         int     `json:"reworkCap"`
	HumanWipCap       int     `json:"humanWipCap"`
	ApprovalTimeout   string  `json:"approvalTimeout"`
	DailyBudget       float64 `json:"dailyBudget"`       // USD per day for agent runs and PM; 0 = no limit
	TaskMaxRuns       int     `json:"taskMaxRuns"`       // dev/design runs a small or medium task may use before asking; 0 = default (8). Large tasks get 4 more (store.LargeTaskExtraRuns)
	DevTimeoutMinutes int     `json:"devTimeoutMinutes"` // max minutes for a single dev run; 0 = default (60)
	BotWipCap         int     `json:"botWipCap"`         // started tasks one bot may hold before new work prefers other bots; 0 = no cap
	// DecisionTimeoutHours: a PM decision card whose recommended choice can be undone is taken on its own
	// when he has not answered for this many hours. 0 = default (4); -1 = never.
	DecisionTimeoutHours int `json:"decisionTimeoutHours"`
	// Packs and PacksOff switch cadora's stack packs (knowledge/packs.go) on or off for the project, beyond
	// what its files show; both empty: the packs its files call for.
	Packs    []string `json:"packs"`
	PacksOff []string `json:"packsOff"`
	// TrustedCategories are task categories (label/size, e.g. "bug/small") that earned auto-merge: a task in
	// one merges on its own when verification passes and every criterion was proved by a machine check.
	// TrustRevoked is when each category last lost it (its record counts from then). See store/trust.go.
	TrustedCategories []string         `json:"trustedCategories,omitempty"`
	TrustRevoked      map[string]int64 `json:"trustRevoked,omitempty"`
	// RetroWindows are the hours (北京时间) in which PM runs its scheduled reviews — the weekly retrospective
	// and the metric patrol — so they can go to the model provider's off-peak hours. Empty: any time.
	// RetroWeekends also allows all of Saturday and Sunday. Hotspot retrospectives are not held back: they
	// stop work that keeps failing, and waiting would cost more than they do.
	RetroWindows  []TimeRange `json:"retroWindows"`
	RetroWeekends bool        `json:"retroWeekends"`
	DevSpaces     []string    `json:"devSpaces"`
	VerifySpaces  []string    `json:"verifySpaces"`
}

// TimeRange is a daily span of 北京时间 as "HH:MM". End before Start runs past midnight; End equal to
// Start is the whole day.
type TimeRange struct {
	Start string `json:"start"`
	End   string `json:"end"`
}

// Beijing is the zone people's times are written in (see store.beijing).
var Beijing = time.FixedZone("CST", 8*60*60)

// ClockMinutes parses "HH:MM" (00:00–23:59) into minutes after midnight.
func ClockMinutes(v string) (int, bool) {
	if len(v) != 5 || v[2] != ':' {
		return 0, false
	}
	h, err1 := strconv.Atoi(v[:2])
	m, err2 := strconv.Atoi(v[3:])
	if err1 != nil || err2 != nil || h < 0 || h > 23 || m < 0 || m > 59 {
		return 0, false
	}
	return h*60 + m, true
}

// Contains reports whether the clock time m (minutes after midnight) falls in the range.
func (r TimeRange) Contains(m int) bool {
	start, ok1 := ClockMinutes(r.Start)
	end, ok2 := ClockMinutes(r.End)
	switch {
	case !ok1 || !ok2:
		return false
	case start == end:
		return true
	case start < end:
		return m >= start && m < end
	default:
		return m >= start || m < end
	}
}

// RetroAllowed reports whether PM may run a scheduled review at t (see RetroWindows).
func (s ProjectSettings) RetroAllowed(t time.Time) bool {
	if len(s.RetroWindows) == 0 {
		return true
	}
	t = t.In(Beijing)
	if s.RetroWeekends && (t.Weekday() == time.Saturday || t.Weekday() == time.Sunday) {
		return true
	}
	m := t.Hour()*60 + t.Minute()
	for _, r := range s.RetroWindows {
		if r.Contains(m) {
			return true
		}
	}
	return false
}

// EffectiveDevTimeoutMinutes returns the single-run timeout for a dev run, defaulting to 60 minutes.
func (s ProjectSettings) EffectiveDevTimeoutMinutes() int {
	if s.DevTimeoutMinutes > 0 {
		return s.DevTimeoutMinutes
	}
	return DefaultDevTimeoutMinutes
}

// EffectiveDesignMode returns a valid designMode ("code", "prototype", or "off").
func (s ProjectSettings) EffectiveDesignMode() string {
	switch s.DesignMode {
	case DesignModeCode, DesignModePrototype, DesignModeOff:
		return s.DesignMode
	default:
		return DesignModeOff
	}
}

// UnmarshalJSON accepts both the current designMode field and the legacy designStage boolean.
func (s *ProjectSettings) UnmarshalJSON(data []byte) error {
	type alias ProjectSettings
	var aux struct {
		alias
		DesignStage *bool `json:"designStage"`
	}
	if err := json.Unmarshal(data, &aux); err != nil {
		return err
	}
	*s = ProjectSettings(aux.alias)
	if s.DesignMode == "" && aux.DesignStage != nil {
		if *aux.DesignStage {
			s.DesignMode = DesignModePrototype
		} else {
			s.DesignMode = DesignModeOff
		}
	}
	return nil
}

type Project struct {
	ID           string `json:"id"`
	Name         string `json:"name"`
	Repo         string `json:"repo"`
	TargetBranch string `json:"targetBranch"`
	// The branch the target was last changed from in the app, and when (0: never changed).
	TargetPrev    string          `json:"targetPrev,omitempty"`
	TargetChanged int64           `json:"targetChanged,omitempty"`
	Settings      ProjectSettings `json:"settings"`
}

type AvatarLook struct {
	Hair  int `json:"hair"`
	Color int `json:"color"`
	Item  int `json:"item"`
	Face  int `json:"face"`
	Skin  int `json:"skin"`
	Eye   int `json:"eye"`
	Blush int `json:"blush"`
}

type Avatar struct {
	Look  *AvatarLook `json:"look,omitempty"`
	Seed  int         `json:"seed"`
	Shape string      `json:"shape"`
}

type BotEngineBinding struct {
	SpaceID    string `json:"spaceId"`
	SpaceName  string `json:"spaceName"`
	EngineKey  string `json:"engineKey"`
	EngineName string `json:"engineName"`
	Available  bool   `json:"available"`
}

type Bot struct {
	ID             string  `json:"id"`
	ProjectID      string  `json:"projectId"`
	Role           string  `json:"role"`
	Name           string  `json:"name"`
	Engine         string  `json:"engine"`
	EngineKey      string  `json:"engineKey,omitempty"`
	FallbackEngine string  `json:"fallbackEngine,omitempty"`
	Model          string  `json:"model,omitempty"`
	SpaceID        string  `json:"spaceId,omitempty"`
	Status         string  `json:"status"`
	CurrentTaskID  string  `json:"currentTaskId,omitempty"`
	LastSeen       int64   `json:"lastSeen"`
	CostToday      float64 `json:"costToday"`
	Enabled        bool    `json:"enabled"`
	Avatar         Avatar  `json:"avatar"`
	Activity       string  `json:"activity,omitempty"`
	// Deleted bots leave the team but stay on record, so past tasks and messages still show who did the work.
	Deleted bool `json:"deleted,omitempty"`
	// Levels are the task sizes (small/medium/large) this bot takes from the pool; empty: any.
	Levels []string `json:"levels"`
	// Tiers is the bot's model ladder: the model and thinking effort it runs with for small, medium and
	// large work (keys are the task sizes). A missing tier or field means the bot's Model / the engine's
	// default. Which tier a run uses: see store.RunTier.
	Tiers map[string]ModelTier `json:"tiers"`
	// EngineBinding names the selected space; SpaceID tracks where the bot last ran.
	EngineBinding *BotEngineBinding `json:"engineBinding"`
}

// ModelTier is the model and thinking effort for one tier of a bot's ladder.
type ModelTier struct {
	Model  string `json:"model,omitempty"`
	Effort string `json:"effort,omitempty"`
}

type Criterion struct {
	ID            string `json:"id"`
	Text          string `json:"text"`
	Status        string `json:"status,omitempty"`
	AutoGenerated bool   `json:"autoGenerated,omitempty"`
	// Source is "rejection" for a criterion added from one of his rejection notes: the next round has to
	// satisfy what he sent back, checked like any other criterion.
	Source string `json:"source,omitempty"`
	// Proof says what a passed criterion rests on: "check" when a command or request proved it (a
	// guarantee), "ai" when only the AI verify bot judged it (best effort); empty when not passed.
	Proof string `json:"proof,omitempty"`
	// Keep marks a criterion that must stay true from now on: the dev bot leaves a regression test for it
	// in the repository, tagged "cadora: <task> <criterion>", so later changes cannot quietly break it.
	// Guard marks a kept criterion that holds before the change as well ("the other side is unchanged"):
	// its test is not expected to fail on the target branch.
	Keep  bool `json:"keep,omitempty"`
	Guard bool `json:"guard,omitempty"`
}

// CriteriaChange is a task activity record. The snapshots retain IDs, ordering and check associations.
type CriteriaChange struct {
	ID            string           `json:"id"`
	By            string           `json:"by"`
	At            int64            `json:"at"`
	Reason        string           `json:"reason"`
	FailedCheck   Check            `json:"failedCheck"`
	FailedRunID   string           `json:"failedRunId,omitempty"`
	SourceMessage string           `json:"sourceMessage,omitempty"`
	Before        CriteriaSnapshot `json:"before"`
	After         CriteriaSnapshot `json:"after"`
}

type CriteriaSnapshot struct {
	Criteria []Criterion `json:"criteria"`
	Checks   []Check     `json:"checks"`
}

type StepSkip struct {
	Step   string `json:"step"`
	Next   string `json:"next"`
	By     string `json:"by"`
	Source string `json:"source"`
	At     int64  `json:"at"`
}

type Task struct {
	SlotLimit       *TaskSlotLimit   `json:"slotLimit,omitempty"`
	CanSkip         bool             `json:"canSkip"`
	SkipReason      string           `json:"skipReason"`
	StepSkips       []StepSkip       `json:"stepSkips,omitempty"`
	CriteriaChanges []CriteriaChange `json:"criteriaChanges,omitempty"`
	CurrentRunKind  string           `json:"-"`
	// RunBotID / RunKind: the bot and kind of the task's latest unfinished (queued or running) run, so
	// cards can show who is working on the current step (a verify bot during verifying). Empty when no
	// run is queued or running; BotID stays the owning bot for reassignment, quota and slots.
	RunBotID string `json:"runBotId,omitempty"`
	RunKind  string `json:"runKind,omitempty"`

	QuotaTarget *QuotaTarget `json:"quotaTarget,omitempty"`
	// EngineKey is "api" when the task's bot runs on the API engine (empty otherwise).
	EngineKey string `json:"engineKey,omitempty"`
	// EngineFailure is why the API engine stopped or holds the task: auth, balance, rate, network or
	// configuration (settings incomplete, no request sent). Empty when it is not stopped by the API engine.
	EngineFailure string `json:"engineFailure,omitempty"`
	// APIInstanceID / APIInstance: the API engine instance the task is pinned to (T-266; 0 and "" when
	// it runs on whichever instance can take it).
	APIInstanceID int64  `json:"apiInstanceId,omitempty"`
	APIInstance   string `json:"apiInstance,omitempty"`
	ID            string `json:"id"`
	ProjectID     string `json:"projectId"`
	Kind          string `json:"kind"`
	Title         string `json:"title"`
	State         string `json:"state"`
	// ParentActivity is derived from child states for an open container. State still controls its lifecycle.
	ParentActivity string `json:"parentActivity,omitempty"`
	ParkedReason   string `json:"parkedReason,omitempty"`
	// QueueReason explains dispatch order. QueueWait separates dependency and quota holds.
	QueueReason string `json:"queueReason,omitempty"`
	QueueWait   string `json:"queueWait,omitempty"`
	// QueueRank counts distinct queued tasks in dispatch order, excluding holds.
	QueueRank int `json:"queueRank,omitempty"`
	// Waiting says why a queued task has not started yet ("马上开始" when it starts at the next poll).
	Waiting     string      `json:"waiting,omitempty"`
	BotID       string      `json:"botId,omitempty"`
	Criteria    []Criterion `json:"criteria"`
	Module      string      `json:"module"`
	Deps        []string    `json:"deps"`
	ReworkCount int         `json:"reworkCount"`
	Branch      string      `json:"branch,omitempty"`
	CommitSHA   string      `json:"commitSha,omitempty"`
	Pushed      bool        `json:"pushed,omitempty"`
	PushedAt    int64       `json:"pushedAt,omitempty"`
	UpdatedAt   int64       `json:"updatedAt"`
	Milestone   string      `json:"milestone,omitempty"`
	PrototypeID string      `json:"prototypeId,omitempty"`
	Summary     string      `json:"summary,omitempty"`
	Flags       []string    `json:"flags"`
	Brief       string      `json:"brief,omitempty"`
	Areas       []string    `json:"areas"`
	LastReport  string      `json:"lastReport,omitempty"`
	Checks      []Check     `json:"checks"`
	// TargetBranch is the project's target branch when the task was opened; the task merges there.
	TargetBranch string `json:"targetBranch,omitempty"`
	// Priority is high, medium or low (default medium). Manual positions take precedence.
	Priority string `json:"priority"`
	// Size is small, medium or large (default medium): how big PM or the person expects the work to be.
	Size string `json:"size"`
	// QueuePos is the persistent board order for drag operations, including waiting tasks.
	QueuePos int `json:"queuePos"`
	// Labels sort tasks by what kind of work they are: one of PresetLabels or anything the person types.
	// Always an array (empty when the task has none).
	Labels []string `json:"labels"`
	// ParentID is the task this one is a sub-task of ("" for a top-level task). Only one level deep.
	ParentID string `json:"parentId,omitempty"`
	// BotPinned: the task keeps its bot (a person or PM chose it). Otherwise any suitable bot of the
	// pool may take it when it runs (see store.pickPoolBot).
	BotPinned bool `json:"botPinned"`
	// DesignReason is why the task does or does not get a design stage, as PM wrote it when creating it.
	DesignReason string `json:"designReason,omitempty"`
	// DesignSkip records who skipped the design stage and when (on the dev task and on the design task).
	DesignSkip *DesignSkip `json:"designSkip,omitempty"`
	// SkipDesign says whether "skip design" is possible now and why not; nil when the task has no design
	// stage. Computed on read (store.Task), not stored.
	SkipDesign *SkipDesignGate `json:"skipDesign,omitempty"`
	// AcceptanceResult is the structured result of the task's latest verification (T-328); nil before the
	// first one, and on single-task reads only. Readers fall back to Summary when it is missing.
	AcceptanceResult *AcceptanceResult `json:"acceptanceResult,omitempty"`
	// Plan is a plan task's latest technical plan (detail reads only).
	Plan *PlanVersion `json:"plan,omitempty"`
	// PlanRounds lists all versions in generation order on plan task details, including an empty array before v1.
	PlanRounds []PlanVersion `json:"planRounds,omitzero"`
}

// AcceptanceResult is one verification of a task, item by item (T-328). It is stored on the task, copied
// into the verify bot's result card, and kept up to date while the run goes (progress) and after it
// (rework, merge). Every field but State is optional: an older record or a card from before T-328 has
// none of them, and the UI then shows Summary (the one-line verdict it always had).
type AcceptanceResult struct {
	RunID     string `json:"runId,omitempty"`
	SpaceName string `json:"spaceName,omitempty"`
	// State is running, passed or failed; stopped when the run ended without a report (lost, canceled).
	State   string           `json:"state"`
	Summary string           `json:"summary,omitempty"`
	Items   []AcceptanceItem `json:"items,omitempty"`
	// Unverified is how many acceptance criteria nothing proved. A passed result with Unverified > 0 is not
	// a full pass: the task waits for the person and never merges on its own.
	Unverified int `json:"unverified,omitempty"`
	// Current and Total: while running, the check being run (1-based) out of how many; 0 when the space
	// has not said (an older space, or still preparing).
	Current   int   `json:"current,omitempty"`
	Total     int   `json:"total,omitempty"`
	StartedAt int64 `json:"startedAt,omitempty"`
	EndedAt   int64 `json:"endedAt,omitempty"`
	// ElapsedSec is how long the verification has run (running: until now, computed on read).
	ElapsedSec int64 `json:"elapsedSec"`
	// Failed verification: this is rework number ReworkCount, handed back to the executing dev bot BotID;
	// Escalated when the rework cap was reached and the person decides instead.
	ReworkCount int    `json:"reworkCount,omitempty"`
	BotID       string `json:"botId,omitempty"`
	BotName     string `json:"botName,omitempty"`
	Escalated   bool   `json:"escalated,omitempty"`
	AutoMerge   bool   `json:"autoMerge,omitempty"`
	// Passed and merged: the commit the task became on the target branch.
	MergeSHA     string `json:"mergeSha,omitempty"`
	TargetBranch string `json:"targetBranch,omitempty"`
	// MessageID is the result card that carries a copy, updated together with the task.
	MessageID string `json:"messageId,omitempty"`
}

// AcceptanceItem is one check of a verification.
type AcceptanceItem struct {
	No          int    `json:"no"`
	ID          string `json:"id"`
	Description string `json:"description"`
	Passed      bool   `json:"passed"`
	// Status is the space's raw status: pass, fail, error, skip, baseline_fail; unverified for a criterion
	// nothing proved (no check, and the AI verify bot could not say).
	Status string `json:"status"`
	// Reason says why it failed; empty when it passed.
	Reason   string   `json:"reason"`
	Criteria []string `json:"criteria,omitempty"`
}

type DesignSkip struct {
	By         string `json:"by"`
	At         int64  `json:"at"`
	DesignTask string `json:"designTask"`
	DevTask    string `json:"devTask"`
}

type SkipDesignGate struct {
	DesignTask string `json:"designTask"`
	DevTask    string `json:"devTask"`
	Allowed    bool   `json:"allowed"`
	Reason     string `json:"reason,omitempty"` // why it is not possible (shown next to the disabled button)
}

// PresetLabels are the labels offered when a task is created or edited; others may be typed in.
var PresetLabels = []string{"bug", "优化", "新功能", "体验", "技术债"}

type Run struct {
	StepSkip *StepSkip `json:"stepSkip,omitempty"`
	// Anomalies the PM patrol found on this run (T-154), oldest first.
	Anomalies []Anomaly `json:"anomalies,omitempty"`

	ID        string   `json:"id"`
	TaskID    string   `json:"taskId"`
	Kind      string   `json:"kind"`
	BotID     string   `json:"botId"`
	SpaceID   string   `json:"spaceId"`
	Engine    string   `json:"engine"`
	State     string   `json:"state"`
	StartedAt int64    `json:"startedAt"`
	EndedAt   int64    `json:"endedAt,omitempty"`
	Summary   string   `json:"summary"`
	Minutes   int      `json:"minutes"`
	Cost      *float64 `json:"cost,omitempty"`
	// Usage: the tokens the engine reported for this run; nil for runs that start no model.
	Usage *RunUsage `json:"usage,omitempty"`
}

// RunUsage is what one run took. Input counts every input token, Cached and CacheWrite included.
// Cost is the API-price equivalent: the engine's own figure (CostSource "engine") or the built-in price
// table (CostSource "price"); "" when neither is known. Known false: the engine reported no tokens.
type RunUsage struct {
	Input      int64   `json:"input"`
	Output     int64   `json:"output"`
	Cached     int64   `json:"cached"`
	CacheWrite int64   `json:"cacheWrite"`
	Model      string  `json:"model,omitempty"`
	Cost       float64 `json:"cost"`
	CostSource string  `json:"costSource,omitempty"`
	Known      bool    `json:"known"`
}

// TaskUsage sums a task's model runs (and its sub-tasks' for a parent). UnknownRuns ran a model but
// reported no tokens; they are counted, never added as zero. Estimated: part of Cost comes from the
// price table; Unpriced runs have tokens but no price.
type TaskUsage struct {
	Runs        int     `json:"runs"`
	UnknownRuns int     `json:"unknownRuns"`
	Input       int64   `json:"input"`
	Output      int64   `json:"output"`
	Cached      int64   `json:"cached"`
	CacheWrite  int64   `json:"cacheWrite"`
	Cost        float64 `json:"cost"`
	Estimated   bool    `json:"estimated,omitempty"`
	Unpriced    int     `json:"unpriced,omitempty"`
	Subtasks    int     `json:"subtasks,omitempty"`
}

// Anomaly is one problem the PM patrol found (T-154). The fingerprint is the same every time the same
// problem is seen again (same kind, same task / project / space) and differs between problems; later
// self-healing and reporting deduplicate on it. ResolvedAt is set by the first patrol that no longer sees it.
type Anomaly struct {
	Fingerprint string   `json:"fingerprint"`
	Kind        string   `json:"kind"` // task_failed, retry_exceeded, idle_queue, slot_mismatch, stalled
	ProjectID   string   `json:"projectId,omitempty"`
	TaskID      string   `json:"taskId,omitempty"`
	Tasks       []string `json:"tasks"`
	RunID       string   `json:"runId,omitempty"`
	SpaceID     string   `json:"spaceId,omitempty"`
	FirstSeen   int64    `json:"firstSeen"`
	LastSeen    int64    `json:"lastSeen"`
	ResolvedAt  int64    `json:"resolvedAt,omitempty"`
	Trigger     string   `json:"trigger"` // what started the patrol that first found it: interval, or event:<kinds>
	Detail      string   `json:"detail"`
}

type QuotaTarget struct {
	SpaceID string `json:"spaceId"`
	Name    string `json:"name"`
	// LocalPause: the engine is paused by the local quick-failure rule, not by a quota answer.
	LocalPause bool `json:"localPause,omitempty"`
}

type QuotaReset struct {
	ID         int64  `json:"id"`
	User       string `json:"user"`
	At         int64  `json:"at"`
	CanceledBy string `json:"canceledBy,omitempty"`
	CanceledAt int64  `json:"canceledAt,omitempty"`
	LocalPause bool   `json:"localPause,omitempty"` // lifted a local pause rather than a quota limit
}

type EngineState struct {
	LimitSource string `json:"limitSource,omitempty"`
	LocalPause  bool   `json:"localPause,omitempty"`
	// AffectedCount is how many open tasks cannot be dispatched because of this engine's limit or pause.
	AffectedCount int          `json:"affectedCount,omitempty"`
	Resets        []QuotaReset `json:"resets,omitempty"`
	LimitReason   string       `json:"limitReason,omitempty"`
	LimitReset    bool         `json:"limitReset,omitempty"`
	Name          string       `json:"name"`
	State         string       `json:"state"`
	Until         int64        `json:"until,omitempty"`
	Utilization   float64      `json:"utilization,omitempty"` // subscription window used, 0..1, when the CLI reports it
	// LimitBot is the bot a pause applies to ("" = every bot on the account); other bots keep running (T-303).
	LimitBot     string `json:"limitBot,omitempty"`
	LimitBotName string `json:"limitBotName,omitempty"`
	// ProbeAt is when the paused account is probed next; ProbeNote what the last probe found.
	ProbeAt   int64  `json:"probeAt,omitempty"`
	ProbeNote string `json:"probeNote,omitempty"`
}

type SpaceResources struct {
	DependencyBytes *int64      `json:"dependencyBytes"`
	MemoryBytes     *int64      `json:"memoryBytes"`
	DiskBytes       *int64      `json:"diskBytes"`
	Largest         []SpacePath `json:"largest"`
}

type SpacePath struct {
	Path  string `json:"path"`
	Bytes int64  `json:"bytes"`
}

type Space struct {
	ProjectShares []ProjectShare  `json:"projectShares,omitempty"`
	Resources     *SpaceResources `json:"resources,omitempty"`
	ID            string          `json:"id"`
	Name          string          `json:"name"`
	State         string          `json:"state"`
	LastSeen      int64           `json:"lastSeen"`
	Labels        []string        `json:"labels"`
	Slots         int             `json:"slots"`
	SlotsUsed     int             `json:"slotsUsed"`
	// HeavyRuns caps the verifications (setup, services, checks) it runs at once; 0: its default, half its
	// slots (at least one).
	HeavyRuns int `json:"heavyRuns"`
	// DiskFreeBytes is the last reported free space, including a measured zero.
	DiskFreeBytes *int64 `json:"diskFreeBytes,omitempty"`
	// MaxSlots is the most slots it may have (its CPU cores, at most 16); RecommendedSlots what suits its
	// cores and memory.
	MaxSlots         int           `json:"maxSlots"`
	RecommendedSlots int           `json:"recommendedSlots"`
	CPU              string        `json:"cpu"`
	Memory           string        `json:"memory"`
	WorkBytes        int64         `json:"workBytes"` // disk used by run worktrees
	RepoBytes        int64         `json:"repoBytes"` // disk used by repository caches
	Engines          []EngineState `json:"engines"`
	Projects         []string      `json:"projects"`
	Running          []SlotRun     `json:"running"` // one per occupied slot
	// RunningByProject splits SlotsUsed (worker slots, merges excluded) by the project each run belongs
	// to (T-744): a project's own count next to what other projects occupy on this shared space.
	// RunningUnknown counts the runs whose project cannot be told (task missing, or its project empty or
	// gone); they are in no project's count. Runs whose task row is missing are not in SlotsUsed (the
	// dispatcher's count), so the split can then exceed it.
	RunningByProject map[string]int `json:"runningByProject"`
	RunningUnknown   int            `json:"runningUnknown"`
	// ProjectSlots is the same split seen from one project; only filled when the request names one
	// (GET /api/v1/spaces?project=<id>).
	ProjectSlots *SpaceProjectSlots `json:"projectSlots,omitempty"`
	// Bots: per-bot slot data for the teams of the projects on this space (T-333). QueuedByBot repeats
	// each bot's queue as a map. A project whose plan cannot be read leaves its bots out (shown as unknown).
	Bots        []SpaceBot     `json:"bots"`
	QueuedByBot map[string]int `json:"queuedByBot"`
	// MergeSlots: independent merge slot data on this space, separate from per-bot slots (T-356).
	// Nil or nil fields mean unknown — never fall back to 0 when the data cannot be read.
	MergeSlots *MergeSlots `json:"mergeSlots"`
	// Version of the space's program; AutoUpdate whether it updates itself to the control plane's
	// version (older programs cannot: they need one manual update). Updating is the version it will
	// switch to once its runs finish; UpdateError why its last update failed.
	Version     string `json:"version"`
	SelfUpdates bool   `json:"selfUpdates"` // its program can update itself
	AutoUpdate  bool   `json:"autoUpdate"`
	Updating    string `json:"updating,omitempty"`
	UpdateError string `json:"updateError,omitempty"`
}

// SlotRun is a run occupying one of a space's slots.
type SlotRun struct {
	// BotID is empty for independent merge slots.
	BotID  string `json:"botId,omitempty"`
	RunID  string `json:"runId"`
	TaskID string `json:"taskId"`
	// ProjectID and ProjectName come from the run's task (T-744). When the task's project cannot be
	// found, ProjectKnown is false, ProjectID is empty and ProjectName is UnknownProject.
	ProjectID    string `json:"projectId"`
	ProjectName  string `json:"projectName"`
	ProjectKnown bool   `json:"projectKnown"`
	Title        string `json:"title"`
	Kind         string `json:"kind"`
	Bot          string `json:"bot,omitempty"`
	StartedAt    int64  `json:"startedAt"`
	LastActivity int64  `json:"lastActivity"` // the last log line
	Stalled      bool   `json:"stalled"`      // no log for a while, or the space stopped reporting on it
}

// UnknownProject names the project of a run whose project cannot be told (T-744): never 0 or empty.
const UnknownProject = "未知"

// SpaceProjectSlots is a space's occupied worker slots seen from one project (T-744): its own runs,
// the runs of other projects sharing the space, and runs whose project cannot be told. The three add
// up to the space's SlotsUsed; they are never merged into one number.
type SpaceProjectSlots struct {
	ProjectID     string `json:"projectId"`
	Running       int    `json:"running"`
	OtherProjects int    `json:"otherProjects"`
	Unknown       int    `json:"unknown"`
}

// ProjectShare describes one project's live share of a worker space.
type ProjectShare struct {
	ProjectID     string `json:"projectId"`
	Running       int    `json:"running"`
	Queued        int    `json:"queued"`
	Share         int    `json:"share"`
	Available     int    `json:"available"`
	Others        int    `json:"others"`
	Reason        string `json:"reason,omitempty"`
	PriorityUntil int64  `json:"priorityUntil,omitempty"`
}

type TaskSlotLimit struct {
	Kind           string `json:"kind"`
	SpaceID        string `json:"spaceId"`
	Used           int    `json:"used"`
	Limit          int    `json:"limit"`
	ProjectRunning int    `json:"projectRunning"`
	Overridable    bool   `json:"overridable"`
	OverrideID     int64  `json:"overrideId,omitempty"`
	Until          int64  `json:"until,omitempty"`
}

// OccupiesWorkerSlot reports whether the run takes one of the space's worker slots (merges have their own).
func (r SlotRun) OccupiesWorkerSlot() bool { return r.Kind != "integrate" }

// SlotsFor splits the space's occupied worker slots for one project.
func (sp Space) SlotsFor(projectID string) SpaceProjectSlots {
	out := SpaceProjectSlots{ProjectID: projectID, Unknown: sp.RunningUnknown}
	for pid, n := range sp.RunningByProject {
		if pid == projectID {
			out.Running += n
		} else {
			out.OtherProjects += n
		}
	}
	return out
}

// SpaceBot is one bot's slot data on a space: its slot limit (developers: the scheduler's share; other
// roles: the project's slot total), queued work, and whether its engine account here is limited for it.
type SpaceBot struct {
	ID        string `json:"id"`
	ProjectID string `json:"projectId"`
	SlotLimit int    `json:"slotLimit"`
	Queued    int    `json:"queued"`
	Limited   bool   `json:"limited"`
	// Engine is the limited account's name in this space's engines (for its details and reset).
	Engine string `json:"engine,omitempty"`
	Until  int64  `json:"until,omitempty"`
}

// MergeSlots is a space's independent merge slot data (T-356): its slot limit, current occupied count,
// and queued merge count, separate from per-bot slots. Any field that cannot be read is nil (encoded as
// JSON null, meaning unknown — never 0). QueuedByProject carries per-project queued merges for the
// projects served by this space; a project whose merge queue cannot be read is omitted (unknown).
type MergeSlots struct {
	Limit           *int           `json:"limit"`
	Used            *int           `json:"used"`
	Queued          *int           `json:"queued"`
	QueuedByProject map[string]int `json:"queuedByProject,omitempty"`
}

type Action struct {
	ID      string `json:"id"`
	Label   string `json:"label"`
	Primary bool   `json:"primary,omitempty"`
}

type InboxTask struct {
	ID        string `json:"id"`
	ProjectID string `json:"projectId"`
	State     string `json:"state"`
	Title     string `json:"title"`
}

// InboxSource is the chat message that raised an inbox item: 查看详情 opens that conversation and
// scrolls to that message. Kind is "proposal" (an investigation's suggestion) or "plan" (a PM draft).
type InboxSource struct {
	Kind           string `json:"kind"`
	ConversationID string `json:"conversationId"`
	MessageID      string `json:"messageId"`
}

type InboxItem struct {
	Waiting bool `json:"waiting,omitempty"`
	// Read: the person marked it read in the inbox (「全部标为已读」); it still waits on them.
	Read          bool         `json:"read,omitempty"`
	AffectedTasks []InboxTask  `json:"affectedTasks,omitempty"`
	QuotaTarget   *QuotaTarget `json:"quotaTarget,omitempty"`
	DecisionKind  string       `json:"decisionKind,omitempty"`
	// Source (suggestions and plans): the message the item was raised from.
	Source *InboxSource `json:"source,omitempty"`
	// Decision (decisions): the complete decision card, so the inbox can show it without the chat.
	Decision *Message `json:"decision,omitempty"`
	// AutoAt (decisions): when the recommended option is taken if he has not answered; 0 when it waits.
	AutoAt      int64    `json:"autoAt,omitempty"`
	ID          string   `json:"id"`
	Kind        string   `json:"kind"`
	ProjectID   string   `json:"projectId,omitempty"`
	TaskID      string   `json:"taskId,omitempty"`
	PrototypeID string   `json:"prototypeId,omitempty"`
	ProposalID  string   `json:"proposalId,omitempty"`
	Title       string   `json:"title"`
	Detail      string   `json:"detail"`
	At          int64    `json:"at"`
	Actions     []Action `json:"actions"`
}

type Conversation struct {
	ID        string `json:"id"`
	Kind      string `json:"kind"`
	ProjectID string `json:"projectId,omitempty"`
	Title     string `json:"title"`
	Preview   string `json:"preview"`
	At        int64  `json:"at"`
	Unread    int    `json:"unread"`
	Pending   int    `json:"pending"`
}

// PrivateReasoning is stored in the message JSON only for model history.
const PrivateReasoning = "_pmReasoning"

// Message is one entry in a conversation. Common fields are columns; the kind-specific
// fields (text, headline, options, …) live in Body and are merged into the JSON object.
type Message struct {
	ID             string
	ConversationID string
	Author         string
	Kind           string
	At             int64
	Body           map[string]any
}

func (m Message) MarshalJSON() ([]byte, error) {
	out := make(map[string]any, len(m.Body)+5)
	for k, v := range m.Body {
		if k == PrivateReasoning {
			continue
		}
		out[k] = v
	}
	out["id"] = m.ID
	out["conversationId"] = m.ConversationID
	out["author"] = m.Author
	out["kind"] = m.Kind
	out["at"] = m.At
	return json.Marshal(out)
}

type PMAnswer struct {
	ChosenLabel string   `json:"chosenLabel"`
	ChosenAt    int64    `json:"chosenAt"`
	TaskIDs     []string `json:"taskIds"`
	BotNames    []string `json:"botNames"`
	// ExistingTaskIDs are open tasks a confirmed draft matched instead of creating again.
	ExistingTaskIDs []string `json:"existingTaskIds,omitempty"`
}

type Decision struct {
	*PMAnswer
	StepSkip *StepSkip `json:"stepSkip,omitempty"`

	ID             string   `json:"id"`
	Kind           string   `json:"kind,omitempty"`
	ProjectID      string   `json:"projectId"`
	TaskID         string   `json:"taskId,omitempty"`
	Question       string   `json:"question"`
	Recommendation string   `json:"recommendation,omitempty"`
	Choice         string   `json:"choice,omitempty"`
	State          string   `json:"state"`
	CreatedAt      int64    `json:"createdAt"`
	Options        []Option `json:"options"`
	// AutoAt is when the recommended option is taken if he has not answered (0: never). Only PM cards
	// whose recommendation can be undone get one (see store.AskPMDecisionReversible).
	AutoAt int64 `json:"autoAt,omitempty"`
}

type Option struct {
	ID          string `json:"id"`
	Label       string `json:"label"`
	Detail      string `json:"detail"`
	Recommended bool   `json:"recommended,omitempty"`
}

type Debt struct {
	ID        string `json:"id"`
	ProjectID string `json:"projectId"`
	TaskID    string `json:"taskId,omitempty"`
	Text      string `json:"text"`
	State     string `json:"state"`
	CreatedAt int64  `json:"createdAt"`
}

// Check is one verification step: a shell command or an HTTP request. Project recipes hold general
// checks (no criteria); a task's own checks name the acceptance criteria they prove.
type Check struct {
	ID       string     `json:"id" yaml:"id"`
	Run      string     `json:"run,omitempty" yaml:"run"`
	HTTP     *HTTPCheck `json:"http,omitempty" yaml:"http"`
	Timeout  int        `json:"timeout,omitempty" yaml:"timeout"` // seconds
	Criteria []string   `json:"criteria,omitempty" yaml:"criteria"`
	// Paths limits a recipe check to changes that touch one of these (a directory ending in "/", a file,
	// or a glob such as "*.go"); empty runs it on every change.
	Paths []string `json:"paths,omitempty" yaml:"paths"`
}

// HTTPCheck requests a URL (absolute, or a path on the first service) and checks the answer.
type HTTPCheck struct {
	Method  string   `json:"method,omitempty" yaml:"method"`
	URL     string   `json:"url" yaml:"url"`
	Body    string   `json:"body,omitempty" yaml:"body"`
	Status  int      `json:"status,omitempty" yaml:"status"`     // default 200
	Has     []string `json:"contains,omitempty" yaml:"contains"` // substrings the body must contain
	JSONHas []string `json:"jsonHas,omitempty" yaml:"json_has"`  // top-level JSON keys that must exist
}

// Screenshot is a picture the verify run takes and uploads.
type Screenshot struct {
	Name     string `json:"name"`
	Viewport int    `json:"viewport"`
	// Path is the page it shows (e.g. /#/p/demo/group), so a clickable preview can open the same page.
	Path       string `json:"path,omitempty"`
	ArtifactID string `json:"artifactId,omitempty"`
	Comparison string `json:"comparison,omitempty"` // before or after, for visual evidence
}

// Investigation is what an investigation run hands back (design §7.8): report.json written by the
// engine, with its evidence files uploaded as artifacts.
type Investigation struct {
	Conclusion    string                  `json:"conclusion"`
	Reproduction  string                  `json:"reproduction,omitempty"` // how the problem shows up, one line
	EvidenceLevel string                  `json:"evidence_level"`         // user | machine | external | code
	Evidence      []InvestigationEvidence `json:"evidence"`
	Proposals     []InvestigationProposal `json:"proposals"`
	Questions     []InvestigationQuestion `json:"questions"`
	NeedEvidence  []string                `json:"need_evidence"`
	Memories      []string                `json:"memories"`
	// CadoraIssue is set when the cause is the cadora platform itself, not the project.
	CadoraIssue *InvestigationCadoraIssue `json:"cadora_issue,omitempty"`
	// Journey is set by a run that walked a feature's journey.
	Journey *JourneyResult `json:"journey,omitempty"`
}

// Journey is one real use of a whole feature, agreed before the work starts: when every task of the feature
// is merged it is walked on the real services, and only then is the feature done (store/journey.go).
type Journey struct {
	Text string `json:"text"` // the steps and what is seen at the end, in the person's words
	// Needs are what only the person can provide (accounts, keys, settings), asked for before the work starts.
	Needs []string `json:"needs,omitempty"`
}

// JourneyResult is how walking a journey went.
type JourneyResult struct {
	Status  string        `json:"status"` // pass | fail | blocked
	Steps   []JourneyStep `json:"steps"`
	Missing []string      `json:"missing,omitempty"`
}

type JourneyStep struct {
	Step   string `json:"step"`
	Status string `json:"status"`
	Note   string `json:"note,omitempty"`
}

type InvestigationCadoraIssue struct {
	Kind   string `json:"kind"`   // bug | improvement
	Reason string `json:"reason"` // why it is the platform's fault, one line
}

type InvestigationEvidence struct {
	File     string `json:"file,omitempty"`
	Note     string `json:"note,omitempty"`
	TaskID   string `json:"task_id,omitempty"`  // an earlier task the conclusion rests on; the card links to it
	Artifact string `json:"artifact,omitempty"` // set by the space once uploaded
	Image    bool   `json:"image,omitempty"`
}

type InvestigationProposal struct {
	Title      string   `json:"title"`
	Brief      string   `json:"brief"`
	Criteria   []string `json:"criteria"`
	Areas      []string `json:"areas"`
	Confidence string   `json:"confidence"` // high | low
}

type InvestigationQuestion struct {
	Question string   `json:"question"`
	Options  []Option `json:"options"`
}

// TechPlan is a technical plan written by the plan bot (plan.json) before backend work that is hard to
// change later: the decisions, what changes, the risks, and the dev tasks it breaks into. The person
// approves it, and approving creates the dev tasks, each with its criteria and checks.
type TechPlan struct {
	Summary        string              `json:"summary"`
	Goal           string              `json:"goal,omitempty"`
	NonGoals       []string            `json:"non_goals,omitempty"`
	Approach       string              `json:"approach"`
	Alternatives   []PlanAlternative   `json:"alternatives,omitempty"`
	API            []PlanAPIChange     `json:"api,omitempty"`
	Data           []PlanDataChange    `json:"data,omitempty"`
	Areas          []string            `json:"areas,omitempty"`
	Risks          []PlanRisk          `json:"risks,omitempty"`
	Tasks          []PlanTask          `json:"tasks"`
	Journey        *Journey            `json:"journey,omitempty"`
	Questions      []PlanQuestion      `json:"questions"`
	AnswerOutcomes []PlanAnswerOutcome `json:"answer_outcomes,omitempty"`
	// ResolvedQuestions are the questions answered in earlier versions whose trade-off still holds,
	// with the decision in force and where this version carries it out (server-computed).
	ResolvedQuestions []PlanResolvedQuestion `json:"resolved_questions,omitempty"`

	// QuestionsError records a recoverable decode error for the caller's run log.
	QuestionsError error `json:"-"`
}

type PlanAlternative struct {
	Title  string `json:"title"`
	WhyNot string `json:"why_not"`
}

type PlanAPIChange struct {
	Method string `json:"method,omitempty"`
	Path   string `json:"path"`
	Change string `json:"change"` // add, change, remove
	Detail string `json:"detail,omitempty"`
}

type PlanDataChange struct {
	Entity    string `json:"entity"`
	Change    string `json:"change"`
	Migration string `json:"migration,omitempty"`
	Rollback  string `json:"rollback,omitempty"`
}

type PlanRisk struct {
	Risk       string `json:"risk"`
	Level      string `json:"level"` // high, medium, low
	Mitigation string `json:"mitigation,omitempty"`
}

type PlanTask struct {
	Title    string      `json:"title"`
	Brief    string      `json:"brief"`
	Size     string      `json:"size,omitempty"`
	Deps     []string    `json:"deps,omitempty"` // titles of earlier tasks in this plan
	Areas    []string    `json:"areas,omitempty"`
	Criteria []string    `json:"criteria"`
	Checks   []PlanCheck `json:"checks,omitempty"`
}

// PlanCheck covers one criterion (1-based) by command, HTTP request, or explicit manual judgment.
type PlanCheck struct {
	Criterion int      `json:"criterion"`
	Run       string   `json:"run,omitempty"`
	URL       string   `json:"url,omitempty"`
	Contains  []string `json:"contains,omitempty"`
	Manual    string   `json:"manual,omitempty"`
}

type PlanQuestion struct {
	Question string       `json:"question"`
	Options  []PlanOption `json:"options"`
	// Reopens names answered questions ("v1:q2") asked again because something changed; ReopenReason says what.
	Reopens      []string `json:"reopens,omitempty"`
	ReopenReason string   `json:"reopen_reason,omitempty"`
}

// PlanResolvedQuestion is a question the person answered and the plan no longer asks.
type PlanResolvedQuestion struct {
	Refs      []string `json:"refs"` // the question in each version that asked it, e.g. v1:q2, v2:q1
	Question  string   `json:"question"`
	AnswerIDs []int64  `json:"answer_ids"`
	Answer    string   `json:"answer"` // the latest answer, which is the one in force
	Adopted   bool     `json:"adopted"`
	Applied   string   `json:"applied,omitempty"` // where this version carries the decision out
	Reason    string   `json:"reason,omitempty"`  // why it was not adopted
}

// PlanAnswerOutcome records the bot's disposition of one stored user answer.
type PlanAnswerOutcome struct {
	AnswerID          int64    `json:"answer_id"`
	AnsweredQuestions []string `json:"answered_questions"`
	Adopted           *bool    `json:"adopted"`
	Reason            string   `json:"reason,omitempty"`
	Applied           string   `json:"applied,omitempty"` // where an adopted answer lands in this version
	Text              string   `json:"text,omitempty"`    // server-provided original for a declined answer
}

type PlanOption struct {
	Label       string `json:"label"`
	Detail      string `json:"detail,omitempty"`
	Recommended bool   `json:"recommended"`
}

// PlanVersion is one version of a task's plan as stored, with who wrote it and what he said about it.
type PlanVersion struct {
	Version  int      `json:"version"`
	RunID    string   `json:"runId"`
	Plan     TechPlan `json:"plan"`
	Model    string   `json:"model,omitempty"`
	Effort   string   `json:"effort,omitempty"`
	CostUSD  float64  `json:"costUSD,omitempty"`
	Feedback string   `json:"feedback,omitempty"` // his request for changes, when he sent it back
	Created  int64    `json:"created"`
	// Tasks are the dev tasks approving this version created.
	Tasks []string `json:"tasks,omitempty"`
	// Answers are every answer stored for this plan task, all versions, oldest first (task detail only).
	Answers  []PlanAnswer  `json:"answers,omitempty"`
	Approval *PlanApproval `json:"approval,omitempty"` // present on the version waiting for approval
	// History is every earlier version, oldest first: what the bot asked, how it handled the answers it had
	// received and the plan it wrote then (task detail only, on the latest version).
	History []PlanVersion `json:"history,omitempty"`
}

// PlanApproval reports what must be addressed before the version can be approved.
type PlanApproval struct {
	OpenQuestions  int    `json:"openQuestions"`
	PendingAnswers int    `json:"pendingAnswers"`
	Message        string `json:"message,omitempty"`
}

// PlanAnswer is one stored answer: typed under a question on the plan, or a chat reply / free note (Question 0).
type PlanAnswer struct {
	ID           int64  `json:"id"`
	Version      int    `json:"version"`
	Question     int    `json:"question"` // 1-based in that version's questions; 0 = not tied to one
	QuestionText string `json:"questionText,omitempty"`
	Text         string `json:"text"`
	MessageID    string `json:"messageId,omitempty"` // the chat message it came from
}
