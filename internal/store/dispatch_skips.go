package store

import (
	"database/sql"
	"errors"
	"fmt"
	"log"
	"sort"
	"strings"
	"sync"
	"time"
)

// Dispatch blind spots (2026-12-21 replay of a week of runs): a task NextRun counted as ready ("马上开始")
// could sit for hours while the spaces that asked for work passed it over in one of nextRun's silent
// `continue`s, and nobody heard of it: the queue patrol stays quiet as long as anything else runs, and the
// dispatch watch as long as some run started recently. T-361 waited 17 hours without a word.
//
// So nextRun notes why it passed each queued run over (skipBook), and the patrol (WatchUnclaimed):
//   - tells the person once when a dev, design, plan or investigate run has been ready for UnclaimedAfter
//     and is still queued, with the reason its target space (or else the latest space) gave and when —
//     also while other work of the project keeps starting, which silences the dispatch watch (T-674);
//   - samples why every queued dev and design run waits, every DispatchSampleEvery, into dispatch_samples,
//     so "why do only one or two bots work" is answered from data (DispatchWaitHours) instead of a replay.

// UnclaimedAfter is how long a ready run may stay queued before the person hears about it.
const UnclaimedAfter = 15 * time.Minute

// DispatchSampleEvery is how often the patrol records why queued runs wait.
const DispatchSampleEvery = 5 * time.Minute

// dispatchSampleDays is how long samples are kept.
const dispatchSampleDays = 30

// readyReason is waitReasons' word for a run that has a free slot and nothing holding it back.
const readyReason = "马上开始"

// notAssignedReason is the skip every space outside the project gives: true, but rarely what holds a run.
const notAssignedReason = "项目没把这类活分给这个空间"

// SpaceSkip is why one space last passed a queued run over, and when.
type SpaceSkip struct {
	SpaceID string `json:"spaceId"`
	Space   string `json:"space"`
	Reason  string `json:"reason"`
	At      int64  `json:"at"`
}

// skipBook is in-memory: a restart forgets it, and the next spaces asking for work fill it again.
type skipBook struct {
	mu sync.Mutex
	// last: run → space → the latest reason that space passed it over. Kept per space (T-674): a space
	// that may not take the run at all, asking every few seconds, used to overwrite the one reason that
	// mattered — why the space bound to the run's bot passed it over.
	last       map[string]map[string]SpaceSkip
	readySince map[string]int64 // run → when the patrol first saw it ready
	alerted    map[string]bool  // run → the person was told it went unclaimed
	sampled    map[string]int64 // project → when its waits were last sampled
}

func (b *skipBook) note(run, spaceID, space, reason string, at int64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.last == nil {
		b.last = map[string]map[string]SpaceSkip{}
	}
	if b.last[run] == nil {
		b.last[run] = map[string]SpaceSkip{}
	}
	b.last[run][spaceID] = SpaceSkip{SpaceID: spaceID, Space: space, Reason: reason, At: at}
}

// skipFor is the reason that best explains why run waits: the one its target space gave (the space its
// bot is bound to; "" for pool runs), else the latest from a space that may take it, else the latest.
// Callers hold b.mu.
func (b *skipBook) skipFor(run, target string) (SpaceSkip, bool) {
	notes := b.last[run]
	if n, ok := notes[target]; ok && target != "" {
		return n, true
	}
	var best, any SpaceSkip
	for _, n := range notes {
		if n.At > any.At || n.At == any.At && n.SpaceID < any.SpaceID {
			any = n
		}
		if n.Reason != notAssignedReason && (n.At > best.At || n.At == best.At && n.SpaceID < best.SpaceID) {
			best = n
		}
	}
	if best.Reason != "" {
		return best, true
	}
	return any, any.Reason != ""
}

// skipsOf lists every space's latest reason for run, latest first. Callers hold b.mu.
func (b *skipBook) skipsOf(run string) []SpaceSkip {
	out := make([]SpaceSkip, 0, len(b.last[run]))
	for _, n := range b.last[run] {
		out = append(out, n)
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].At > out[j].At || out[i].At == out[j].At && out[i].SpaceID < out[j].SpaceID
	})
	return out
}

// noteSkip records why nextRun passed a queued run over on a space.
func (s *Store) noteSkip(run, spaceID, space, reason string) {
	s.skips.note(run, spaceID, space, reason, s.now())
}

// dispatchReadFail: a read the dispatch decision rests on failed (T-674). It used to be read as "no" or
// "nothing queued", so /next answered 204 and the space idled while the queue looked healthy. Now /next
// answers 503 naming the stage: the space retries with backoff, and the dispatch watch (noteNext) reports
// the stage with the error.
func dispatchReadFail(stage string, err error) error {
	if err == nil {
		return nil
	}
	var se *Error
	if errors.As(err, &se) {
		return err
	}
	log.Printf("dispatch: %s failed: %v", stage, err)
	return &Error{Status: 503, Code: "DISPATCH_READ", Stage: stage, cause: err, Message: fmt.Sprintf("派工读取失败（%s）：%v", stage, err)}
}

// UnclaimedRun is a queued run that could start but has not been taken.
type UnclaimedRun struct {
	Run       string `json:"run"`
	Task      string `json:"task"`
	Kind      string `json:"kind"`
	ReadyMins int    `json:"readyMins"`
	// LastSkip is the reason that best explains the wait (see skipFor; "" when no space has asked for work
	// since), SkipSpace the space that gave it and SkipAt when. Skips is every space's latest reason.
	LastSkip  string      `json:"lastSkip,omitempty"`
	SkipSpace string      `json:"skipSpace,omitempty"`
	SkipAt    int64       `json:"skipAt,omitempty"`
	Skips     []SpaceSkip `json:"skips,omitempty"`
}

func unclaimed(q queuedAgentRun, readyMins int, b *skipBook) UnclaimedRun {
	u := UnclaimedRun{Run: q.run, Task: q.task, Kind: q.kind, ReadyMins: readyMins}
	if n, ok := b.skipFor(q.run, q.target); ok {
		u.LastSkip, u.SkipSpace, u.SkipAt = n.Reason, n.Space, n.At
	}
	if skips := b.skipsOf(q.run); len(skips) > 0 {
		u.Skips = skips
	}
	return u
}

// WatchUnclaimed is the patrol's dispatch check for every project (see the top of the file).
func (s *Store) WatchUnclaimed() error {
	rows, err := s.db.Query("SELECT id FROM projects WHERE " + realProject + " ORDER BY id")
	if err != nil {
		return err
	}
	var projects []string
	for rows.Next() {
		var id string
		rows.Scan(&id)
		projects = append(projects, id)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	queued := map[string]bool{}
	for _, p := range projects {
		if err := s.watchUnclaimed(p, queued); err != nil {
			return err
		}
	}
	// Forget runs that are no longer queued.
	b := &s.skips
	b.mu.Lock()
	for run := range b.readySince {
		if !queued[run] {
			delete(b.readySince, run)
			delete(b.alerted, run)
		}
	}
	for run := range b.last {
		if !queued[run] {
			delete(b.last, run)
		}
	}
	b.mu.Unlock()
	return nil
}

// queuedAgentRun: target is the space the run's bot is bound to when the run must use that binding
// (the same rule as nextRun's useBinding), "" for pool runs.
type queuedAgentRun struct{ run, task, kind, target string }

func (s *Store) queuedAgentRuns(projectID string) ([]queuedAgentRun, error) {
	rows, err := s.db.Query(`SELECT r.id, r.task_id, r.kind,
			CASE WHEN t.bot_pinned OR r.repair OR json_extract(nullif(r.result,''),'$.transientCount') IS NOT NULL
				THEN COALESCE(b.engine_space_id,'') ELSE '' END
		FROM runs r JOIN tasks t ON t.id=r.task_id LEFT JOIN bots b ON b.id=r.bot_id
		WHERE t.project_id=? AND r.state='queued' AND r.cancel=0 AND r.kind IN ('dev','design','plan','investigate') ORDER BY r.rowid`, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []queuedAgentRun
	for rows.Next() {
		var q queuedAgentRun
		if err := rows.Scan(&q.run, &q.task, &q.kind, &q.target); err != nil {
			return nil, err
		}
		out = append(out, q)
	}
	return out, rows.Err()
}

func (s *Store) watchUnclaimed(projectID string, queued map[string]bool) error {
	runs, err := s.queuedAgentRuns(projectID)
	if err != nil {
		return err
	}
	now := s.now()
	b := &s.skips
	b.mu.Lock()
	if b.readySince == nil {
		b.readySince, b.alerted, b.sampled = map[string]int64{}, map[string]bool{}, map[string]int64{}
	}
	sample := now-b.sampled[projectID] >= DispatchSampleEvery.Milliseconds()
	if sample {
		b.sampled[projectID] = now
	}
	b.mu.Unlock()
	if len(runs) == 0 {
		return nil
	}
	reasons := s.waitReasons(projectID).reasons
	var due []UnclaimedRun
	type row struct{ task, kind, reason, skip string }
	var samples []row
	b.mu.Lock()
	for _, q := range runs {
		queued[q.run] = true
		why := reasons[q.task]
		if why == readyReason {
			if b.readySince[q.run] == 0 {
				b.readySince[q.run] = now
			}
		} else {
			delete(b.readySince, q.run)
		}
		skip, _ := b.skipFor(q.run, q.target)
		if since := b.readySince[q.run]; since > 0 && now-since >= UnclaimedAfter.Milliseconds() && !b.alerted[q.run] {
			b.alerted[q.run] = true
			due = append(due, unclaimed(q, int((now-since)/60000), b))
		}
		if sample {
			samples = append(samples, row{q.task, q.kind, why, skip.Reason})
		}
	}
	b.mu.Unlock()
	if len(due) == 0 && len(samples) == 0 {
		return nil
	}
	return s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		for _, r := range samples {
			if _, err := tx.Exec("INSERT INTO dispatch_samples(project_id,at,task_id,kind,reason,skip) VALUES(?,?,?,?,?,?)",
				projectID, now, r.task, r.kind, truncate(r.reason, 200), truncate(r.skip, 200)); err != nil {
				return err
			}
		}
		if sample {
			if _, err := tx.Exec("DELETE FROM dispatch_samples WHERE at<?", now-int64(dispatchSampleDays)*24*3600*1000); err != nil {
				return err
			}
		}
		for _, u := range due {
			text, detail := unclaimedLine(u)
			if err := postPMProactive(tx, now, projectID, text, detail, u.Task); err != nil {
				return err
			}
		}
		return nil
	})
}

// unclaimedLine is what PM says about a ready run nobody took.
func unclaimedLine(u UnclaimedRun) (text, detail string) {
	step := map[string]string{"design": "设计", "dev": "开发", "plan": "方案", "investigate": "调查"}[u.Kind]
	if u.LastSkip == "" {
		text = fmt.Sprintf("%s 的%s已经能开工 %d 分钟了，但还没有空间来领它，我继续盯着。", u.Task, step, u.ReadyMins)
		detail = "排队判断它有空槽位、没有被依赖或额度挡住，但这段时间没有空间领走它：可能是空间没在要活，或者槽位被别的项目占着。可以让我查一下派工（diagnose_dispatch）。"
		return
	}
	at := atBeijing(u.SkipAt, "15:04")
	text = fmt.Sprintf("%s 的%s已经能开工 %d 分钟了，还没派出去：空间 %s 在 %s 跳过了它，原因是%s。", u.Task, step, u.ReadyMins, u.SkipSpace, at, u.LastSkip)
	var others []string
	for _, k := range u.Skips {
		if k.Space != u.SkipSpace || k.Reason != u.LastSkip {
			others = append(others, fmt.Sprintf("%s（%s）：%s", k.Space, atBeijing(k.At, "15:04"), k.Reason))
		}
	}
	detail = "排队判断它可以马上开始，但空间来领活时被跳过了。最该看的跳过原因：" + u.SkipSpace + "（" + at + "）：" + u.LastSkip
	if len(others) > 0 {
		detail += "\n其他空间：" + strings.Join(others, "；")
	}
	return
}

// unclaimedNow lists the project's queued agent runs the patrol has seen ready, longest first.
func (s *Store) unclaimedNow(projectID string) []UnclaimedRun {
	runs, err := s.queuedAgentRuns(projectID)
	if err != nil {
		return nil
	}
	now := s.now()
	b := &s.skips
	b.mu.Lock()
	defer b.mu.Unlock()
	var out []UnclaimedRun
	for _, q := range runs {
		since := b.readySince[q.run]
		if since == 0 {
			continue
		}
		out = append(out, unclaimed(q, int((now-since)/60000), b))
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].ReadyMins > out[j].ReadyMins })
	return out
}

// DispatchWaitHours is how many hours queued dev and design runs spent waiting, by kind of reason, over
// the last `hours` hours (from dispatch_samples). A run waiting through one sample counts one sample period.
func (s *Store) DispatchWaitHours(projectID string, hours int) (map[string]float64, error) {
	rows, err := s.db.Query("SELECT reason, skip FROM dispatch_samples WHERE project_id=? AND at>=?",
		projectID, s.now()-int64(hours)*3600*1000)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]float64{}
	per := DispatchSampleEvery.Hours()
	for rows.Next() {
		var reason, skip string
		if err := rows.Scan(&reason, &skip); err != nil {
			return nil, err
		}
		out[waitCategory(reason, skip)] += per
	}
	for k, v := range out {
		out[k] = float64(int(v*10+0.5)) / 10
	}
	return out, rows.Err()
}

// waitCategory groups a wait reason (waitReasons' text, which names tasks and spaces) into a few kinds.
func waitCategory(reason, skip string) string {
	switch {
	case reason == readyReason && skip != "":
		return "能开工却被空间跳过"
	case reason == readyReason:
		return "能开工但没有空间来领"
	case strings.HasPrefix(reason, "依赖 "), strings.Contains(reason, "原型确认"):
		return "等前置任务或原型"
	case strings.HasPrefix(reason, "槽位"):
		return "槽位满"
	case strings.Contains(reason, "额度"), strings.Contains(reason, "限流"), strings.Contains(reason, "本地规则"), strings.Contains(reason, "引擎报告"):
		return "引擎额度"
	case strings.Contains(reason, "预算"):
		return "每日预算"
	case strings.Contains(reason, "等你处理"):
		return "等你处理的事满了"
	case strings.Contains(reason, "改动范围重叠"), strings.Contains(reason, "合并后再开工"):
		return "改动范围重叠"
	case strings.Contains(reason, "本轮结束后再开始"):
		return "同组任务串行"
	case strings.Contains(reason, "空间版本太旧"):
		return "空间版本太旧"
	case strings.Contains(reason, "不在线"), strings.Contains(reason, "没有分配"):
		return "没有在线空间"
	case reason == "":
		return "原因未知"
	}
	return "其他"
}

// sortedWaitHours lists DispatchWaitHours largest first, for a readable diagnosis.
func sortedWaitHours(m map[string]float64) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool { return m[keys[i]] > m[keys[j]] || m[keys[i]] == m[keys[j]] && keys[i] < keys[j] })
	out := make([]string, len(keys))
	for i, k := range keys {
		out[i] = fmt.Sprintf("%s %.1f 小时", k, m[k])
	}
	return out
}
