package store

import (
	"fmt"
	"regexp"
	"time"

	"cadora/internal/engine"
)

var transientError = regexp.MustCompile(`(?i)\b(EAI_AGAIN|ETIMEDOUT|ESOCKETTIMEDOUT|ECONNRESET|ECONNREFUSED|ECONNABORTED|` +
	`ENOTFOUND|ENETUNREACH|EHOSTUNREACH|EPIPE|timeout|timed out|deadline exceeded|` +
	`no such host|temporary failure in name resolution|dns (lookup |resolution )?(failed|failure|error)|` +
	`network (disconnect|error|unreachable|disconnected|is unreachable|failure|connection (lost|was lost)|interrupted)|` +
	`failed to (connect|resolve)|could not resolve host|socket hang up|` +
	`connection (disconnected|reset|closed|lost|refused|aborted)|` +
	`stream disconnected|broken pipe|error sending request|unexpected EOF|` +
	`unresponsive|not responding|process (is not responding|hung|stalled|not responsive)|no response from (process|engine)|overloaded)\b|` +
	`网络(连接)?(断开|中断|异常|错误|不可达)|连接(断开|中断|重置)|DNS.*(失败|错误)|超时|无响应|未响应|失去响应`)
var authError = regexp.MustCompile(`(?i)\b(401 unauthorized|http 401|unauthorized|auth failed|invalid authentication credentials|` +
	`invalid (x-)?api[ _-]?key|invalid_api_key|` +
	`authentication[_ ](failed|error)|not logged in|token expired|login required)\b|` +
	`鉴权失败|认证失败|登录已过期|未登录`)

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
func (f *flowTx) retryTransient(id, bot, summary, failure string, count int) error {
	if count >= MaxAttempts {
		if failure == engine.FailureNetwork {
			return f.parkEngineFailure(bot, failure, summary)
		}
		if _, err := f.tx.Exec("UPDATE tasks SET state='parked',parked_reason=?,updated=? WHERE id=?", summary, f.now, f.t.ID); err != nil {
			return err
		}
		return f.say(f.by, chatLine{Text: fmt.Sprintf("我重试了 %d 次仍没能继续 %s，请检查运行记录后再重试", count, f.t.ID), Detail: summary})
	}
	at := f.now + (30 * time.Second << count).Milliseconds()
	label := "临时错误，" + time.UnixMilli(at).In(f.s.Now().Location()).Format("01-02 15:04:05 MST") + " 后重试"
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
	if _, err = f.tx.Exec("UPDATE tasks SET state=CASE WHEN state IN ('developing','investigating') THEN 'ready' ELSE state END,updated=? WHERE id=?", f.now, f.t.ID); err != nil {
		return err
	}
	return f.say(f.by, chatLine{Text: fmt.Sprintf("我执行 %s 时遇到%s", f.t.ID, label), Detail: summary})
}
