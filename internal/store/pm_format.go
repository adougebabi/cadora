package store

import (
	"regexp"
	"strings"
	"unicode/utf8"
)

// PM message tone and folding (T-157 C3/C4, rule pm-proactive-patrol):
//   - Lead with the conclusion in natural, colloquial first-person speech.
//   - Never dump template field lists (e.g. "状态：… / 错误码：… / 请求数：…") or raw status codes in the body.
//   - Fold logs, request counts, error/status codes, and structured diagnostic blocks into `detail`
//     (rendered in the existing「展开详情」foldable section) so the main body stays one crisp sentence.

var (
	detailsBlockRE = regexp.MustCompile(`(?is)<details\b[^>]*>(.*?)</details>`)
	summaryTagRE   = regexp.MustCompile(`(?is)<summary\b[^>]*>.*?</summary>`)
	fencedCodeRE   = regexp.MustCompile("(?s)```[^\\n]*\\n?(.*?)```")
	mdHeadingRE    = regexp.MustCompile(`^\s*#{1,6}\s+`)
	bulletPrefixRE = regexp.MustCompile(`^\s*(?:[-*•]\s+|\d+[.)、]\s+)`)
	fieldLineRE    = regexp.MustCompile(`^\s*(?:[-*•]\s+)?(?:【([^】]{1,16})】|\*\*([^*:：]{1,16})\*\*|([A-Za-z0-9_\p{Han}]{1,14}))\s*[:：]\s*(.+)$`)
	detailHeaderRE = regexp.MustCompile(`^\s*(?:#{1,6}\s*)?(?:技术细节|展开详情|详情|详细日志|日志|报错日志|错误日志|报错详情|错误详情|原始日志|原始输出|调用详情|诊断信息|details?|logs?)\s*[:：]?\s*$`)

	// Technical detail detectors: logs, HTTP/exit status codes, error codes, request counts, stack traces.
	httpStatusRE   = regexp.MustCompile(`(?i)\bHTTP(?:/[\d.]+)?\s+[1-5]\d{2}\b|\bstatus(?:_code)?\s*[:=]\s*[1-5]\d{2}\b|\b[45]\d{2}\s+(?:Bad\s+Request|Unauthorized|Forbidden|Not\s+Found|Too\s+Many\s+Requests|Internal\s+Server\s+Error|Bad\s+Gateway|Service\s+Unavailable|Gateway\s+Timeout)\b`)
	errorCodeRE    = regexp.MustCompile(`(?i)(?:错误码|状态码|退出码|返回码)\s*[:：=]?\s*[A-Za-z0-9_.-]+|\bexit\s+(?:code|status)\s*[:=]?\s*-?\d+\b|\b(?:err(?:or)?_?code|status_?code)\s*[:=]\s*[A-Za-z0-9_.-]+|\bE(?:CONNREFUSED|CONNRESET|TIMEDOUT|NOTFOUND|ACCES|PIPE|AI_AGAIN|NOENT|BUSY)\b`)
	requestCountRE = regexp.MustCompile(`(?i)(?:请求数|请求次数|调用次数|并发数|requests?|req_count|total_requests)\s*[:：=]\s*\d+|\b\d+\s*(?:req/s|rps|requests)\b|\d+\s*次请求`)
	logLineRE      = regexp.MustCompile(`(?i)^\s*(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}|\[\d{2}:\d{2}:\d{2}\]|\[?(?:ERROR|WARN|FATAL|PANIC)\]?[:\s]|FAIL:\s|panic:\s|goroutine\s+\d+|Traceback\s|npm ERR!|at\s+\S+\s+\([^)]+:\d+|→\s*运行\s)`)

	// Inline technical snippets stripped from a narrative sentence when folded into detail.
	inlineTechParenRE = regexp.MustCompile(`(?i)[（(][^）)]*(?:HTTP\s*[1-5]\d{2}|错误码|状态码|退出码|返回码|请求数|请求次数|status(?:_code)?\s*[:=]|exit\s+(?:code|status)|requests?\s*[:=]|\b[45]\d{2}\b|E(?:CONN|TIME|NOTFOUND|ACCES|PIPE|AI_)[A-Z_]*)[^）)]*[)）]`)
	inlineTechTailRE  = regexp.MustCompile(`(?i)[，,；;:\s]*(?:(?:HTTP(?:/[\d.]+)?\s+[1-5]\d{2}(?:\s+[A-Za-z ]+)?)|(?:(?:错误码|状态码|退出码|返回码|请求数|请求次数|调用次数)\s*[:：=]?\s*[A-Za-z0-9_.-]+)|(?:(?:status(?:_code)?|err(?:or)?_?code|exit\s+(?:code|status)|requests?|req_count|err)\s*[:=]\s*[A-Za-z0-9_.-]+)|\b[45]\d{2}\s+(?:Bad\s+Request|Unauthorized|Forbidden|Not\s+Found|Too\s+Many\s+Requests|Internal\s+Server\s+Error|Bad\s+Gateway|Service\s+Unavailable|Gateway\s+Timeout)\b|\bE(?:CONNREFUSED|CONNRESET|TIMEDOUT|NOTFOUND|ACCES|PIPE|AI_AGAIN|NOENT|BUSY)\b)`)
	fillerPrefixRE    = regexp.MustCompile(`^(?:收到|好的呢)[，,。！!\s]*`)
	multiPunctRE      = regexp.MustCompile(`[，,；;]{2,}`)
)

var techFieldKeys = map[string]bool{
	"错误码": true, "状态码": true, "返回码": true, "退出码": true,
	"请求数": true, "请求次数": true, "调用次数": true, "重试次数": true,
	"日志": true, "报错": true, "报错日志": true, "错误日志": true, "错误": true, "异常": true,
	"堆栈": true, "错误详情": true, "报错详情": true, "原始错误": true, "原始输出": true,
	"响应": true, "判定依据": true, "技术细节": true, "详情": true, "耗时": true, "延迟": true,
	"status_code": true, "statuscode": true, "error_code": true, "errorcode": true,
	"code": true, "http": true, "http_status": true, "requests": true, "request_count": true,
	"req_count": true, "retries": true, "exit_code": true, "exitcode": true,
	"log": true, "logs": true, "trace": true, "stack": true, "stderr": true, "stdout": true,
	"latency": true, "detail": true, "details": true, "raw": true,
}

var reportFieldKeys = map[string]bool{
	"状态": true, "当前状态": true, "任务": true, "任务号": true, "任务id": true, "任务编号": true,
	"原因": true, "阻塞原因": true, "现象": true, "影响": true, "结论": true, "建议": true,
	"下一步": true, "恢复时间": true, "进展": true, "进度": true, "结果": true, "摘要": true,
	"汇总": true, "卡点": true, "位置": true, "队列": true,
	"queue": true, "state": true, "status": true, "reason": true, "next": true,
	"summary": true, "task": true, "result": true,
}

// formatPMBody normalizes any finalized PM text/event message body in place.
func formatPMBody(author, kind string, body map[string]any) {
	if author != "pm" || (kind != "text" && kind != "event") || body == nil {
		return
	}
	if streaming, _ := body["streaming"].(bool); streaming {
		return
	}
	text, _ := body["text"].(string)
	if strings.TrimSpace(text) == "" {
		return
	}
	existingDetail, _ := body["detail"].(string)
	// Never polish away a partial sentence.
	if body["replyStatus"] != nil {
		return
	}
	headline, detail := FormatPMText(text, existingDetail)
	// For plain multi-paragraph answers, fold the original paragraphs without
	// replacing the formatter's handling of explicit details or technical logs.
	if body["finishReason"] == "stop" && detail == "" {
		first, rest, multiline := strings.Cut(text, "\n")
		if multiline && strings.HasPrefix(headline, first+"\n") {
			headline, detail = first, rest
		}
	}
	body["text"] = headline
	if detail != "" {
		body["detail"] = detail
	} else {
		delete(body, "detail")
	}
}

// FormatPMText turns raw PM copy into a unified colloquial headline and an optional folded detail block.
// Clean conversational text without template lists or technical details passes through unchanged.
func FormatPMText(text, existingDetail string) (headline, detail string) {
	raw := strings.TrimSpace(strings.ReplaceAll(text, "\r\n", "\n"))
	existingDetail = strings.TrimSpace(strings.ReplaceAll(existingDetail, "\r\n", "\n"))
	if raw == "" {
		return "", existingDetail
	}

	var details []string
	addDetail := func(s string) {
		s = strings.TrimSpace(s)
		if s == "" {
			return
		}
		for _, prev := range details {
			if prev == s {
				return
			}
		}
		details = append(details, s)
	}

	// 1. Extract explicit <details>…</details> blocks.
	cleaned := detailsBlockRE.ReplaceAllStringFunc(raw, func(block string) string {
		m := detailsBlockRE.FindStringSubmatch(block)
		if len(m) > 1 {
			inner := summaryTagRE.ReplaceAllString(m[1], "")
			addDetail(inner)
		}
		return "\n"
	})

	// 2. Extract fenced code blocks (logs, command output, JSON dumps).
	cleaned = fencedCodeRE.ReplaceAllStringFunc(cleaned, func(block string) string {
		m := fencedCodeRE.FindStringSubmatch(block)
		if len(m) > 1 {
			addDetail(m[1])
		}
		return "\n"
	})

	// 3. Classify remaining lines into narrative vs template fields vs technical details.
	type fieldEntry struct {
		key   string
		norm  string
		value string
		raw   string
		tech  bool
	}
	lines := strings.Split(cleaned, "\n")
	var narrative []string
	var fields []fieldEntry
	var rawTemplateLines []string
	inDetailSection := false

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" {
			inDetailSection = false
			continue
		}
		if detailHeaderRE.MatchString(trimmed) {
			inDetailSection = true
			continue
		}
		if inDetailSection {
			addDetail(trimmed)
			continue
		}
		if key, val, ok := matchFieldLine(trimmed); ok {
			norm := strings.ToLower(strings.TrimSpace(key))
			if techFieldKeys[norm] {
				fields = append(fields, fieldEntry{key: key, norm: norm, value: val, raw: trimmed, tech: true})
				rawTemplateLines = append(rawTemplateLines, trimmed)
				continue
			}
			if reportFieldKeys[norm] {
				fields = append(fields, fieldEntry{key: key, norm: norm, value: val, raw: trimmed, tech: false})
				rawTemplateLines = append(rawTemplateLines, trimmed)
				continue
			}
		}
		if isTechnicalLine(trimmed) {
			if cleanedLine := stripInlineTech(trimmed); looksUsableNarrative(cleanedLine) && len(narrative) == 0 && !logLineRE.MatchString(trimmed) {
				narrative = append(narrative, cleanedLine)
				addDetail(trimmed)
			} else {
				addDetail(trimmed)
			}
			continue
		}
		narrative = append(narrative, mdHeadingRE.ReplaceAllString(trimmed, ""))
	}

	// Decide how to handle captured field lines:
	// - Any tech field always goes into detail.
	// - Two or more structured field lines (or any report field paired with tech fields) are a template block:
	//   keep them out of the main text and synthesize a natural sentence if there is no narrative line yet.
	hasTechField := false
	for _, f := range fields {
		if f.tech {
			hasTechField = true
			break
		}
	}
	if len(fields) >= 2 || hasTechField {
		addDetail(strings.Join(rawTemplateLines, "\n"))
		if len(narrative) == 0 {
			var kv = map[string]string{}
			for _, f := range fields {
				if !f.tech && kv[f.norm] == "" {
					kv[f.norm] = stripInlineTech(f.value)
				}
			}
			if synth := synthesizeFromFields(kv); synth != "" {
				narrative = append(narrative, synth)
			}
		}
	} else if len(fields) == 1 {
		// Single non-tech field line like "结论：…" -> strip robotic prefix into natural prose.
		f := fields[0]
		if len(details) > 0 || existingDetail != "" || f.norm == "结论" || f.norm == "进展" || f.norm == "状态" {
			narrative = append(narrative, stripInlineTech(f.value))
		} else {
			narrative = append(narrative, f.raw)
		}
	}

	addDetail(existingDetail)
	joinedDetail := strings.Join(details, "\n")

	body := strings.TrimSpace(strings.Join(narrative, "\n"))
	if body == "" {
		if joinedDetail != "" {
			body = "我发现了些异常情况，具体信息收在详情里了，你可以展开看看。"
		} else {
			body = raw
		}
	}
	body = polishTone(body)

	// A long reply keeps its opening (the conclusion) and folds the rest into「展开详情」: on a phone more
	// than a few lines is a wall nobody reads, and lists of findings belong in the detail.
	// Cut the original text, not the polished body, so the detail keeps his words exactly.
	if joinedDetail == "" && utf8.RuneCountInString(body) > PMBodyMax {
		lead, rest := splitLead(raw)
		return polishTone(mdHeadingRE.ReplaceAllString(lead, "")), rest
	}

	// C4: whenever technical detail is folded into「展开详情」, the main body stays strictly one sentence.
	if joinedDetail != "" {
		first, rest := splitFirstSentence(body)
		first = strings.TrimSpace(bulletPrefixRE.ReplaceAllString(first, ""))
		if rest != "" && !strings.Contains(joinedDetail, rest) {
			joinedDetail = rest + "\n" + joinedDetail
		}
		return first, strings.TrimSpace(joinedDetail)
	}
	return body, ""
}

func matchFieldLine(line string) (key, val string, ok bool) {
	m := fieldLineRE.FindStringSubmatch(line)
	if len(m) < 5 {
		return "", "", false
	}
	key = m[1]
	if key == "" {
		key = m[2]
	}
	if key == "" {
		key = m[3]
	}
	val = strings.TrimSpace(m[4])
	if key == "" || val == "" {
		return "", "", false
	}
	return key, val, true
}

func isTechnicalLine(line string) bool {
	if logLineRE.MatchString(line) || httpStatusRE.MatchString(line) || errorCodeRE.MatchString(line) || requestCountRE.MatchString(line) {
		return true
	}
	if (strings.HasPrefix(line, "{") && strings.HasSuffix(line, "}")) || (strings.HasPrefix(line, "[") && strings.HasSuffix(line, "]") && strings.Contains(line, `"`)) {
		return true
	}
	return false
}

func stripInlineTech(s string) string {
	out := inlineTechParenRE.ReplaceAllString(s, "")
	out = inlineTechTailRE.ReplaceAllString(out, "")
	out = multiPunctRE.ReplaceAllString(out, "，")
	out = strings.TrimSpace(out)
	out = strings.Trim(out, "，,；;:：")
	out = strings.TrimSpace(out)
	return out
}

func looksUsableNarrative(s string) bool {
	s = strings.TrimSpace(s)
	if utf8.RuneCountInString(s) < 6 {
		return false
	}
	// Must contain at least one Chinese character or natural words (not just an error token/path).
	for _, r := range s {
		if r >= 0x4e00 && r <= 0x9fff {
			return true
		}
	}
	return false
}

func synthesizeFromFields(kv map[string]string) string {
	pick := func(keys ...string) string {
		for _, k := range keys {
			if v := strings.TrimSpace(kv[k]); v != "" {
				return strings.TrimRight(v, "。！!")
			}
		}
		return ""
	}
	conclusion := pick("结论", "进展", "进度", "结果", "摘要", "summary", "result")
	task := pick("任务", "任务号", "任务id", "任务编号", "task")
	state := pick("状态", "当前状态", "state", "status")
	reason := pick("原因", "阻塞原因", "现象", "卡点", "reason")
	next := pick("下一步", "建议", "恢复时间", "next")

	var parts []string
	switch {
	case conclusion != "":
		if task != "" && !strings.Contains(conclusion, task) {
			parts = append(parts, task+" "+conclusion)
		} else {
			parts = append(parts, conclusion)
		}
	case task != "" && state != "":
		parts = append(parts, task+" 现在"+colloquialState(state))
	case state != "":
		parts = append(parts, "队列现在"+colloquialState(state))
	case task != "":
		parts = append(parts, task+" 遇到了点情况")
	}
	if reason != "" {
		if len(parts) == 0 {
			parts = append(parts, "这边卡住了，因为"+reason)
		} else if !strings.Contains(parts[0], reason) {
			parts = append(parts, "原因是"+reason)
		}
	}
	if next != "" {
		if len(parts) == 0 {
			parts = append(parts, "接下来"+next)
		} else if !strings.Contains(strings.Join(parts, "，"), next) {
			parts = append(parts, "下一步"+next)
		}
	}
	if len(parts) == 0 {
		return ""
	}
	return strings.Join(parts, "，") + "。"
}

func colloquialState(s string) string {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "blocked", "stuck", "阻塞", "卡住", "停滞":
		return "卡住了"
	case "failed", "error", "失败", "报错":
		return "跑失败了"
	case "recovered", "ok", "healthy", "恢复", "正常":
		return "恢复正常了"
	case "done", "merged", "完成", "已完成", "已合并":
		return "已经做完了"
	default:
		return s
	}
}

func polishTone(s string) string {
	lines := strings.Split(s, "\n")
	for i, l := range lines {
		t := strings.TrimSpace(l)
		if i == 0 {
			t = fillerPrefixRE.ReplaceAllString(t, "")
		}
		t = strings.ReplaceAll(t, "！", "。")
		t = strings.TrimSpace(t)
		lines[i] = t
	}
	return strings.TrimSpace(strings.Join(lines, "\n"))
}

// splitFirstSentence returns the first sentence of s (single line) and whatever follows it.
func splitFirstSentence(s string) (first, rest string) {
	s = strings.TrimSpace(s)
	if s == "" {
		return "", ""
	}
	// First, split on newline if the first line is already a complete sentence or standalone line.
	head, afterNL, hasNL := strings.Cut(s, "\n")
	head = strings.TrimSpace(head)
	// Within the first line, cut at the first Chinese sentence terminator (。 or ？).
	for i, r := range head {
		if r == '。' || r == '？' {
			end := i + utf8.RuneLen(r)
			first = strings.TrimSpace(head[:end])
			rem := strings.TrimSpace(head[end:])
			if hasNL {
				afterNL = strings.TrimSpace(afterNL)
				if rem != "" && afterNL != "" {
					rest = rem + "\n" + afterNL
				} else if afterNL != "" {
					rest = afterNL
				} else {
					rest = rem
				}
			} else {
				rest = rem
			}
			return first, rest
		}
	}
	if hasNL {
		return head, strings.TrimSpace(afterNL)
	}
	return head, ""
}

// PMBodyMax is how long PM's message body may be before the rest is folded into its detail.
const PMBodyMax = 200

var listLineRE = regexp.MustCompile(`^\s*(?:[-*•·]|\d+[.、)）])\s*`)

// splitLead splits a long body into its opening, up to PMBodyMax and stopping before the first list, and
// the rest. The opening is at least the first sentence.
func splitLead(body string) (lead, rest string) {
	lines := strings.Split(body, "\n")
	n, used := 0, 0
	for n < len(lines) {
		l := strings.TrimSpace(lines[n])
		if listLineRE.MatchString(l) || (n > 0 && used+utf8.RuneCountInString(l) > PMBodyMax) {
			break
		}
		used += utf8.RuneCountInString(l)
		n++
	}
	if n == 0 || used > PMBodyMax {
		first, more := splitFirstSentence(body)
		return strings.TrimSpace(first), strings.TrimSpace(more)
	}
	return strings.TrimSpace(strings.Join(lines[:n], "\n")), strings.TrimSpace(strings.Join(lines[n:], "\n"))
}
