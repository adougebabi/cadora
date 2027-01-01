package store

import (
	"fmt"
	"regexp"
	"strings"
	"time"

	"cadora/internal/engine"
)

// MergePrepareFailed starts the summary of an integrate run that failed before it had a worktree to merge in.
const MergePrepareFailed = "准备合并失败："

// stopMergeNetwork: the merge stopped because the git host could not be reached several times in a row.
const stopMergeNetwork = "merge_network"

var legacyDevTimeout = regexp.MustCompile(`^超过 \d+ 分钟没做完，已停止$`)

// gitNetworkError: a git transfer that lost its connection (T-958). "signal: killed" alone is not one: git
// kills its helper after any failure, so it only counts next to one of these.
const gitNetworkError = `early EOF|RPC failed|GnuTLS recv error|TLS connection was non-properly terminated|` +
	`HTTP/2 stream( \d+)? was not closed cleanly|`

var networkDNSError = regexp.MustCompile(`(?i)\b(` + gitNetworkError + `EAI_AGAIN|EAI_NODATA|EAI_NONAME|EAI_FAIL|ETIMEDOUT|ESOCKETTIMEDOUT|` +
	`ECONNRESET|ECONNREFUSED|ECONNABORTED|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|EHOSTDOWN|ENETDOWN|EPIPE|` +
	`getaddrinfo|no such host|name or service not known|server misbehaving|temporary failure in name resolution|` +
	`dns (lookup |resolution )?(failed|failure|error|timeout)|` +
	`network (disconnect|error|unreachable|disconnected|is unreachable|failure|connection (lost|was lost)|interrupted)|` +
	`failed to (connect|resolve)|could not resolve host|unable to connect|can'?t reach the api server|cannot reach the api server|` +
	`fetch failed|socket hang up|connection (disconnected|reset|closed|lost|refused|aborted|timed out)|` +
	`stream disconnected|broken pipe|error sending request|unexpected EOF|i/o timeout|tls handshake timeout)\b|` +
	`网络(连接)?(断开|中断|异常|错误|不可达|波动|抖动|故障|超时)|连接(断开|中断|重置|失败|超时)|DNS.*(失败|错误|超时|异常)|域名解析(失败|错误|超时)`)

var transientError = regexp.MustCompile(`(?i)\b(` + gitNetworkError + `EAI_AGAIN|EAI_NODATA|EAI_NONAME|EAI_FAIL|ETIMEDOUT|ESOCKETTIMEDOUT|` +
	`ECONNRESET|ECONNREFUSED|ECONNABORTED|ENOTFOUND|ENETUNREACH|EHOSTUNREACH|EHOSTDOWN|ENETDOWN|EPIPE|` +
	`getaddrinfo|timeout|timed out|deadline exceeded|` +
	`no such host|name or service not known|server misbehaving|temporary failure in name resolution|` +
	`dns (lookup |resolution )?(failed|failure|error|timeout)|` +
	`network (disconnect|error|unreachable|disconnected|is unreachable|failure|connection (lost|was lost)|interrupted)|` +
	`failed to (connect|resolve)|could not resolve host|unable to connect|can'?t reach the api server|cannot reach the api server|` +
	`fetch failed|socket hang up|connection (disconnected|reset|closed|lost|refused|aborted|timed out)|` +
	`stream disconnected|broken pipe|error sending request|unexpected EOF|` +
	`unresponsive|not responding|process (is not responding|hung|stalled|not responsive)|no response from (process|engine)|overloaded)\b|` +
	`网络(连接)?(断开|中断|异常|错误|不可达|波动|抖动|故障|超时)|连接(断开|中断|重置|失败|超时)|DNS.*(失败|错误|超时|异常)|域名解析(失败|错误|超时)|超时|无响应|未响应|失去响应`)
var authError = regexp.MustCompile(`(?i)\b(401 unauthorized|http 401|unauthorized|auth failed|invalid authentication credentials|` +
	`invalid (x-)?api[ _-]?key|invalid_api_key|` +
	`authentication[_ ](failed|error)|not logged in|token expired|login required)\b|` +
	`鉴权失败|认证失败|登录已过期|未登录`)

// T-241: a single dev run exceeded its time limit. Keep the branch and saved progress, free the slot,
// and requeue the dev step for the same bot without counting a rework or failure.
func (f *flowTx) requeueDevTimeout(runID, botID string, r RunResult, summary string) error {
	if len(r.BranchFiles) > 0 {
		if _, err := f.tx.Exec("UPDATE tasks SET changed_files=? WHERE id=?", encodeJSON(r.BranchFiles), f.t.ID); err != nil {
			return err
		}
	}
	if botID != "" {
		if _, err := f.tx.Exec(`UPDATE bots SET status='idle', activity='', current_task_id=''
			WHERE id=? AND current_task_id=? AND NOT EXISTS (SELECT 1 FROM runs WHERE bot_id=? AND state='running')`, botID, f.t.ID, botID); err != nil {
			return err
		}
	}
	var attempt int
	var repair bool
	if err := f.tx.QueryRow("SELECT attempt, repair FROM runs WHERE id=?", runID).Scan(&attempt, &repair); err != nil {
		return err
	}
	if attempt < 1 {
		attempt = 1
	}
	if err := queueRun(f.tx, f.now, f.t.ID, "dev", botID, attempt); err != nil {
		return err
	}
	if repair {
		if _, err := f.tx.Exec("UPDATE runs SET repair=1 WHERE task_id=? AND state='queued'", f.t.ID); err != nil {
			return err
		}
	}
	if _, err := f.tx.Exec("UPDATE tasks SET state='ready', parked_reason='', updated=? WHERE id=?", f.now, f.t.ID); err != nil {
		return err
	}
	limit := f.p.Settings.EffectiveDevTimeoutMinutes()
	text := fmt.Sprintf("我开发 %s 超过了 %d 分钟，已停掉本次运行、保留已有进度并释放槽位，重新排队接着做", f.t.ID, limit)
	return f.say(f.by, chatLine{Text: text, Detail: summary})
}

// mergeNetworkFailure: an integrate run lost its connection while preparing (fetching the repository), before
// anything was merged or pushed. Later steps keep their own handling: a push may have gone through. The full
// summary is read, since git's own words come last.
func mergeNetworkFailure(kind string, r RunResult) bool {
	return kind == "integrate" && r.Outcome == "failed" && !r.NoBranch && !r.NoRetry && !r.Conflict && len(r.Checks) == 0 &&
		strings.HasPrefix(r.Summary, MergePrepareFailed) && networkDNSError.MatchString(r.Summary)
}

// Structured provider reports take precedence over incidental words in logs.
func classifyFailure(r *RunResult) bool {
	if r.Outcome != "failed" && r.Outcome != "quota" {
		return false
	}
	if r.Quota != nil && r.Quota.Source != "" && r.Quota.Source != "text" {
		return false
	}
	switch {
	case r.EngineFailure == engine.FailureAuth || (r.EngineFailure == "" && authError.MatchString(r.Summary)):
		r.Outcome = "quota"
		r.Quota = &engine.QuotaReport{Source: "auth", Raw: r.Summary}
	case r.EngineFailure == engine.FailureNetwork || transientError.MatchString(r.Summary):
		r.Outcome = "failed"
		r.Quota = nil
		r.ResetAt = 0
		return true
	case r.Outcome == "failed" && engine.QuotaText(r.Summary):
		r.Outcome = "quota"
		if r.Quota == nil {
			r.Quota = &engine.QuotaReport{Source: "text", Raw: r.Summary}
		}
	}
	return false
}

// Keep the scheduler's attempt and repair flag. Only the consecutive transport
// interruptions advance, independently of rework and lost-run accounting.
func (f *flowTx) retryTransient(id, runKind, bot, summary, failure string, count int) error {
	if bot != "" {
		if _, err := f.tx.Exec(`UPDATE bots SET status='idle', activity='', current_task_id=''
			WHERE id=? AND current_task_id=? AND NOT EXISTS (SELECT 1 FROM runs WHERE bot_id=? AND state='running')`, bot, f.t.ID, bot); err != nil {
			return err
		}
	}
	merge := runKind == "integrate" // no bot and no model behind it: the only thing to reach is the git host
	if count >= MaxAttempts {
		if merge {
			return f.park(summary, stopMergeNetwork)
		}
		if failure == engine.FailureNetwork {
			devRunID := ""
			if runKind == "dev" {
				devRunID = id
			}
			return f.parkEngineFailure(devRunID, bot, failure, summary)
		}
		if _, err := f.tx.Exec("UPDATE tasks SET state='parked',parked_reason=?,updated=? WHERE id=?", summary, f.now, f.t.ID); err != nil {
			return err
		}
		if runKind == "dev" {
			_, err := insertMessage(f.tx, f.now, "group:"+f.t.ProjectID, botAuthor(bot), "result", map[string]any{
				"taskId": f.t.ID, "phase": "result", "outcome": "fail", "detail": summary,
				"headline":    fmt.Sprintf("我重试了 %d 次仍没能继续，请检查运行记录后再重试。", count),
				"development": map[string]any{"state": "stopped", "runId": id, "reason": "多次重试未成功", "canSubmit": true}})
			return err
		}
		return f.say("pm", chatLine{Text: fmt.Sprintf("%s 重试了 %d 次还是没过，你看一下运行记录再决定要不要重跑", f.t.ID, count), Detail: summary})
	}
	delay := 30 * time.Second << count
	at := f.now + delay.Milliseconds()
	when := atBeijing(at, "01-02 15:04:05")
	kind := "临时错误"
	if failure == engine.FailureNetwork || networkDNSError.MatchString(summary) {
		kind = "网络或 DNS 临时错误"
	}
	label := fmt.Sprintf("%s（不计失败、不换 bot），等待 %d 秒，将于 %s 后由原 bot 自动重试", kind, int(delay.Seconds()), when)
	if merge {
		kind = "网络临时错误（连不上 GitHub）"
		label = fmt.Sprintf("%s，不占用合并的尝试次数，等待 %d 秒，将于 %s 后自动重试合并", kind, int(delay.Seconds()), when)
	}
	next, err := nextFreeID(f.tx, "run", "R-", "runs")
	if err != nil {
		return err
	}
	if _, err = f.tx.Exec(`UPDATE runs SET state='transient',summary=?,result=json_set(result,'$.retryAt',?,'$.outcome','transient') WHERE id=?`, label+"："+summary, at, id); err != nil {
		return err
	}
	if _, err = f.tx.Exec(`INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,attempt,repair,summary,result)
 SELECT ?,task_id,kind,bot_id,'',engine,'queued',0,?,attempt,repair,?,json_object('transientCount',?,'retryAt',?) FROM runs WHERE id=?`, next, f.now, label, count+1, at, id); err != nil {
		return err
	}
	if _, err = f.tx.Exec("UPDATE tasks SET state=CASE WHEN state IN ('developing','investigating') THEN 'ready' ELSE state END,parked_reason='',updated=? WHERE id=?", f.now, f.t.ID); err != nil {
		return err
	}
	return f.say("pm", chatLine{Text: fmt.Sprintf("%s 刚才遇到%s，%s 后自动再试（不算失败）", f.t.ID, kind, when), Detail: summary})
}
