// Package pm is the project manager bot (design §7): it reads the person's message, looks at the project,
// changes state only through tools, shows a compact live progress line, and answers. Routine flow
// (verification, rework, merging, quota) is handled by rules, not by PM.
package pm

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

// MaxSteps bounds one turn's tool loop: PM must answer within this many model calls. The last call
// gets no tools, so a long look-around still ends in an answer built from what PM found.
const MaxSteps = 24

// TurnTimeout bounds one turn end to end (reviewing prototypes and pages takes a few minutes, and a long answer
// streams for several more; a model that stops sending is cut sooner by the provider's idle watchdog).
const TurnTimeout = 15 * time.Minute

// MaxContinues is how many times one turn asks the model to go on after an answer hit its output limit.
const MaxContinues = 2

// MaxTurnTokens caps the tokens one turn may spend; past it PM answers with what it has.
const MaxTurnTokens = 1_500_000

// pmMaxOutputTokens caps a single PM model call so thinking-by-default models/proxies cannot burn 32K-128K
// output tokens on one tool call or short reply (PM continues automatically via MaxContinues if needed).
const pmMaxOutputTokens = 16384

// SummarizeAfter is how many PM-chat messages may pile up before the rolling summary is rewritten.
const SummarizeAfter = 30

type Agent struct {
	Store *store.Store
	// Models picks the chat model for a project: the API engine instance its PM bot uses (chatmodel.Resolver).
	// Nil uses Provider for every project (tests).
	Models   func(projectID string) provider.Provider
	Provider provider.Provider
	// AssistModel is the helper model for summaries and failure explanations; nil, or returning nil, means
	// "use the project's PM model". Assist is the same for tests (a Switch holding nil: none).
	AssistModel func() provider.Provider
	Assist      *provider.Switch
	Log         *log.Logger

	mu       sync.Mutex
	queues   map[string]chan job // one worker per conversation, so turns never overlap
	drafting map[string]bool     // projects whose description PM is drafting
	pending  sync.WaitGroup

	retroChecked time.Time // when Watch last looked for due retrospectives
}

type job struct {
	conversation string
	message      *model.Message
	report       *store.Report // set for a report-back turn (§7.6) instead of message
	retro        *store.RetroJob
}

func New(st *store.Store, p provider.Provider) *Agent {
	return &Agent{Store: st, Provider: p, Log: log.Default(), queues: map[string]chan job{}}
}

// Handle is called after the person posts a message. It returns at once; PM works in the background.
func (a *Agent) Handle(m *model.Message) {
	a.enqueue(job{conversation: m.ConversationID, message: m})
}

// enqueue hands a turn to the conversation's worker, so turns in one conversation never overlap.
func (a *Agent) enqueue(j job) {
	conv := j.conversation
	a.mu.Lock()
	q, ok := a.queues[conv]
	if !ok {
		q = make(chan job, 32)
		a.queues[conv] = q
		go a.worker(q)
	}
	a.mu.Unlock()
	a.pending.Add(1)
	select {
	case q <- j:
	default:
		a.pending.Done()
		a.Log.Printf("pm: queue for %s is full", conv)
		if j.message != nil {
			w := replyWriter{store: a.Store, conv: conv, retryOf: j.message.ID, status: "error", notice: "我会在队列有空位时接受重试。"}
			if err := w.finish("我的消息队列已满，原消息已保留。", ""); err != nil {
				a.Log.Printf("pm: %s: %v", conv, err)
			}
		}
	}
}

func (a *Agent) worker(q chan job) {
	var held []job
	for {
		var j job
		if len(held) > 0 {
			j, held = held[0], held[1:]
		} else {
			var ok bool
			if j, ok = <-q; !ok {
				return
			}
		}
		// Several messages of his waiting at once are one turn: the turn reads the chat up to now, so
		// answering each of them separately would answer the later ones again and again.
		if plainMessage(j) {
			for more := true; more; {
				select {
				case n, ok := <-q:
					if !ok {
						more = false
						break
					}
					if plainMessage(n) && n.conversation == j.conversation && len(held) == 0 {
						a.pending.Done() // folded into this turn
						j = n
					} else {
						held = append(held, n) // a card click or a report: runs after, in order
					}
				default:
					more = false
				}
			}
		}
		ctx, cancel := context.WithTimeout(context.Background(), TurnTimeout)
		if err := a.turn(ctx, j); err != nil {
			a.Log.Printf("pm: %s: %v", j.conversation, err)
		}
		cancel()
		a.pending.Done()
	}
}

// plainMessage is a message he typed (not a card click, a note to a bot, a report or a retrospective),
// the kind several of which can be answered in one turn.
func plainMessage(j job) bool {
	if j.message == nil || j.message.Author != "user" {
		return false
	}
	if id, _ := j.message.Body["decisionId"].(string); id != "" {
		return false
	}
	to, _ := j.message.Body["to"].(string)
	return to == "" || to == "pm"
}

// Wait blocks until every queued turn has finished (tests).
func (a *Agent) Wait() { a.pending.Wait() }

// model is the chat model behind the project's PM.
func (a *Agent) model(projectID string) provider.Provider {
	if a.Models != nil {
		return a.Models(projectID)
	}
	return a.Provider
}

// assist is the helper model, nil when the PM model does that work.
func (a *Agent) assist() provider.Provider {
	if a.AssistModel != nil {
		return a.AssistModel()
	}
	if a.Assist != nil {
		return a.Assist.Current()
	}
	return nil
}

func (a *Agent) recordUsage(projectID string, p provider.Provider, res provider.Response) {
	u := res.Usage
	cached := u.PromptTokensDetails.CachedTokens
	if u.PromptTokens > 0 || u.CompletionTokens > 0 || cached > 0 {
		if err := a.Store.RecordPMUsage(projectID, int64(u.PromptTokens), int64(u.CompletionTokens), int64(cached), provider.CostOf(p, res)); err != nil {
			a.Log.Printf("pm: record usage for %s: %v", projectID, err)
		}
	}
}

func (a *Agent) turn(ctx context.Context, j job) error {
	kind, projectID, _ := strings.Cut(j.conversation, ":")
	if kind == "inbox" {
		return a.inboxTurn(ctx, j)
	}
	if j.report != nil {
		return a.reportTurn(ctx, projectID, j.report)
	}
	if j.retro != nil {
		return a.retroTurn(ctx, j.retro)
	}
	text, _ := j.message.Body["text"].(string)
	if to, _ := j.message.Body["to"].(string); to != "" && to != "pm" {
		return a.noteToBot(projectID, j.conversation, to, text)
	}
	// Card clicks are explicit instructions. Never let a later message or the
	// model's choice of draft redirect them to another open proposal.
	if id, _ := j.message.Body["decisionId"].(string); id != "" && j.message.Body["optionId"] == draftOptBuild {
		m, err := a.Store.OpenPMDraft(projectID, id)
		if err != nil || m == nil {
			return err
		}
		t := toolset(a.Store, projectID, j.message.ID)
		t.conv = m.ConversationID
		out, summary := t.buildDraft(m)
		body := map[string]any{"text": "我" + summary + "。"}
		if summary == "" {
			body = map[string]any{"text": "我这次没有新建任务。", "detail": out}
		}
		_, err = a.Store.PostMessage(j.conversation, "pm", "text", body)
		return err
	}
	pmBot := a.pmBot(projectID)
	a.setPM(pmBot, "working", "理解你的需求")
	defer a.setPM(pmBot, "idle", "")

	progress, err := a.Store.PostMessage(j.conversation, "pm", "progress", liveBody([]string{"看你说的"}, false, false, false, "", ""))
	if err != nil {
		return err
	}
	// The card lists what PM actually does, one plain line per tool call (activity.go).
	actions := []string{"看你说的"}
	writing := false
	show := func() {
		a.Store.UpdateMessage(progress.ID, liveBody(actions, writing, false, false, "", ""))
		label := actions[len(actions)-1]
		if writing {
			label = "写回复"
		}
		a.setPM(pmBot, "working", label)
	}
	w := &replyWriter{store: a.Store, conv: j.conversation, onStart: func() {
		if !writing {
			writing = true
			show()
		}
	}}
	finished := false
	defer func() {
		// A turn that ends early (store error, timeout) still closes its steps and the half-written reply,
		// so a reloaded chat never shows PM thinking or writing forever.
		if !finished {
			a.Store.UpdateMessage(progress.ID, liveBody(actions, false, true, true, "", "这次没处理完"))
			w.finish("这次没处理完，你可以再说一次。", "")
		}
	}()

	msgs, err := a.turnContext(projectID, j.conversation, j.message)
	if err != nil {
		return err
	}
	llm := a.model(projectID)
	tools := toolset(a.Store, projectID, j.message.ID)
	tools.conv = j.conversation
	tools.vision = provider.AcceptsImages(llm)
	var reply, replyDetail string
	var did []string
	spent, continues, stepsUsed := 0, 0, 0
	turnStart := time.Now()
	for i := 0; i < MaxSteps; i++ {
		stepsUsed = i + 1
		w.round()
		req := provider.Request{Messages: msgs, Tools: tools.defs(), MaxTokens: pmMaxOutputTokens, DisableThinking: true, OnDelta: w.write}
		if i == MaxSteps-1 || spent >= MaxTurnTokens {
			// Out of steps or budget: answer now from what was found, saying what is still open. The tools stay
			// in the request (only calling them is off) so the prompt prefix, and its cache, stay the same.
			req.NoToolCalls = true
			req.Messages = append(append([]provider.Message{}, msgs...), provider.Message{Role: "system",
				Content: "这一轮能用的步数到了。不要再调用工具，根据已经查到的直接回答他；没查完的部分说清楚查到哪了、下一步是什么。"})
		}
		stepStart := time.Now()
		res, err := llm.Chat(ctx, req)
		if stepElapsed := time.Since(stepStart); stepElapsed >= 2*time.Second {
			a.Log.Printf("pm: %s step=%d/%d model=%s elapsed=%s in=%d out=%d cached=%d tools=%d err=%v",
				j.conversation, i+1, MaxSteps, llm.Name(), stepElapsed.Round(time.Millisecond),
				res.Usage.PromptTokens, res.Usage.CompletionTokens, res.Usage.PromptTokensDetails.CachedTokens,
				len(res.Message.ToolCalls), err)
		}
		if err != nil {
			reply, replyDetail = failureText(err)
			w.retryOf = j.message.ID
			w.reason, w.status = "", "error"
			w.notice = "我这次没能完成回复。"
			if strings.TrimSpace(w.buf.String()) != "" {
				reply = w.buf.String()
				w.status = "read_error"
				w.notice = "我读取回复时出错了，已保留收到的部分。"
			}
			break
		}
		a.recordUsage(projectID, llm, res)
		spent += res.Usage.PromptTokens + res.Usage.CompletionTokens
		m := res.Message
		m.Role = "assistant"
		w.reason = res.FinishReason
		w.reasoning = m.ReasoningContent
		w.modelName = llm.Name()
		switch w.reason {
		case "length":
			if i < MaxSteps-1 && continues < MaxContinues {
				continues++
				if len(m.ToolCalls) > 0 {
					// A tool call cut off mid-arguments cannot be trusted: run none of this round's calls.
					w.discard()
					msgs = append(msgs, provider.Message{Role: "system",
						Content: "你上一次的输出超过了长度上限，工具调用被截断了，一个都没有执行。把要做的事拆成几次较小的工具调用重新来。"})
				} else {
					// Keep what was written and let the model carry on from where it stopped.
					w.keep(m.Content)
					msgs = append(msgs, provider.Message{Role: "assistant", Content: m.Content, ReasoningContent: m.ReasoningContent},
						provider.Message{Role: "system", Content: "你上一条回复写到一半到了长度上限。从断开的地方直接接着写，不要重复已经写过的内容，也不要加开场白。"})
				}
				continue
			}
			w.retryOf = j.message.ID
			w.status = "length"
			w.notice = "我的回复达到了长度上限，未能写完。"
		case "", "stop", "tool_calls", "function_call":
			if res.Unconfirmed {
				w.retryOf = j.message.ID
				w.status = "unconfirmed"
				w.notice = "我没收到结束信号，回复可能不完整。"
			}
		default:
			w.retryOf = j.message.ID
			w.status = "interrupted"
			w.notice = "我的回复提前结束了，内容可能不完整。"
		}
		if w.notice != "" {
			reply = w.kept + m.Content
			break
		}
		if len(m.ToolCalls) == 0 || req.NoToolCalls {
			reply = strings.TrimSpace(w.kept + m.Content)
			if reply == "" && req.NoToolCalls {
				// Some models/proxies ignore tool_choice=none and emit a tool call with empty text.
				// Retry once with Tools omitted completely so the model can only answer in text.
				w.round()
				fallbackReq := req
				fallbackReq.Tools = nil
				fallbackReq.NoToolCalls = false
				if res2, err2 := llm.Chat(ctx, fallbackReq); err2 == nil {
					a.recordUsage(projectID, llm, res2)
					w.reason = res2.FinishReason
					w.reasoning = res2.Message.ReasoningContent
					reply = strings.TrimSpace(w.kept + res2.Message.Content)
				}
			}
			break
		}
		// Text written before deciding to call tools is not the answer: clear it, keep the bubble open.
		w.discard()
		w.reasoning = nil
		msgs = append(msgs, m)
		for _, tc := range m.ToolCalls {
			if l := toolActivity(tc.Function.Name, tc.Function.Arguments); l != actions[len(actions)-1] {
				if len(actions) == 1 && actions[0] == "看你说的" {
					actions = actions[:0]
				}
				actions = append(actions, l)
			}
			writing = false
			show()
			out, summary := tools.run(tc.Function.Name, tc.Function.Arguments)
			if summary != "" {
				did = append(did, summary)
				actions[len(actions)-1] = summary // what it did, in place of what it set out to do
				show()
			}
			msgs = append(msgs, provider.Message{Role: "tool", ToolCallID: tc.ID, Name: tc.Function.Name, Content: out})
		}
		if look := tools.takeLooks(); look != nil {
			msgs = append(msgs, *look)
		}
	}
	if reply == "" && w.notice == "" {
		if len(did) > 0 {
			reply = "我已经完成了这些操作：" + strings.Join(did, "；") + "。你可以继续告诉我下一步要做什么。"
		} else {
			reply = "这次没能在限定步数内想清楚，我先停在这里。你可以换个说法再说一次。"
		}
	}
	summary := "处理完了"
	if len(did) > 0 {
		summary = strings.Join(did, "；")
	}
	final := liveBody(actions, false, w.notice != "", true, summary, w.notice)
	w.annotate(final)
	finished = true
	a.Store.UpdateMessage(progress.ID, final)
	// The final text replaces whatever was streamed: what a reconnecting client loads is the whole answer.
	if err := w.finish(reply, replyDetail); err != nil {
		return err
	}
	if len(did) > 0 {
		a.Store.LogProgress(projectID, time.Now().Format("01-02 15:04")+" "+summary)
	}
	if turnElapsed := time.Since(turnStart); turnElapsed >= 5*time.Second {
		a.Log.Printf("pm: %s turn=%s steps=%d spent=%d", j.conversation, turnElapsed.Round(time.Millisecond), stepsUsed, spent)
	}
	a.maybeSummarize(ctx, projectID)
	return nil
}

var steps = []string{"理解你的需求", "查看任务和约束", "拆解任务、写验收标准", "派工", "写回复"}

// writeStep is the step shown while the reply text streams in.
const writeStep = 4

// replyFlushEvery bounds how often a streaming reply is written to the store (and pushed to clients).
const replyFlushEvery = 120 * time.Millisecond

// replyWriter streams PM's answer into one text message. Every write stores the whole text so far (never an
// increment), so a client that misses updates or reconnects reloads the same text instead of appending twice.
type replyWriter struct {
	retryOf, modelName string
	reasoning          *string
	store              *store.Store
	conv               string
	onStart            func()
	msgID              string
	buf                strings.Builder
	kept               string // text an earlier round wrote that this answer continues (after an output limit)
	startedRound       bool
	flushed            time.Time
	reason             string
	notice             string
	status             string
}

// round starts a new model call: text from an earlier round is not part of this answer.
func (w *replyWriter) round() {
	w.buf.Reset()
	w.buf.WriteString(w.kept)
	w.startedRound = strings.TrimSpace(w.kept) != ""
}

// keep makes this round's text part of the answer: the next round continues it. It takes the message text,
// not what streamed, since a server that answered in one piece may not have streamed anything.
func (w *replyWriter) keep(text string) {
	w.kept += text
}

func (w *replyWriter) write(piece string) {
	w.buf.WriteString(piece)
	text := w.buf.String()
	if !w.startedRound {
		if strings.TrimSpace(text) == "" {
			return
		}
		w.onStart()
		w.startedRound = true
	}
	if w.msgID == "" {
		m, err := w.store.PostMessage(w.conv, "pm", "text", map[string]any{"text": strings.TrimLeft(text, " \n"), "streaming": true})
		if err != nil {
			return
		}
		w.msgID, w.flushed = m.ID, time.Now()
		return
	}

	if time.Since(w.flushed) >= replyFlushEvery {
		w.flush()
	}
}

func (w *replyWriter) flush() {
	w.store.UpdateMessage(w.msgID, map[string]any{"text": strings.TrimLeft(w.buf.String(), " \n"), "streaming": true})
	w.flushed = time.Now()
}

// discard clears text streamed in a round that turned into tool calls.
func (w *replyWriter) discard() {
	w.kept = ""
	if w.msgID != "" && strings.TrimSpace(w.buf.String()) != "" {
		w.buf.Reset()
		w.flush()
	}
	w.buf.Reset()
}

func (w *replyWriter) annotate(body map[string]any) {
	if w.reason != "" {
		body["finishReason"] = w.reason
	}
	if w.notice != "" {
		body["replyNotice"] = w.notice
		body["replyStatus"] = w.status
	}
}

// finish stores the final reply, in the streamed message when there is one, and closes it.
func (w *replyWriter) finish(reply, detail string) error {
	body := map[string]any{"text": reply}
	w.annotate(body)
	if w.retryOf != "" {
		body["retryOf"] = w.retryOf
	}
	saveReasoning(body, w.modelName, w.reasoning)
	if detail != "" {
		body["detail"] = detail
	}
	if w.msgID == "" {
		m, err := w.store.PostMessage(w.conv, "pm", "text", body)
		if err == nil {
			w.msgID = m.ID
		}
		return err
	}
	return w.store.UpdateMessage(w.msgID, body)
}

func saveReasoning(body map[string]any, name string, value *string) {
	if value != nil {
		body[model.PrivateReasoning] = map[string]string{"model": name, "content": *value}
	}
}

func stepFor(tool string) int {
	switch tool {
	case "list_tasks", "get_task", "list_constraints", "view_prototype", "review_prototype", "view_images", "project_status", "task_runs", "recall", "diagnose", "engine_quota", "task_log", "diagnose_dispatch":
		return 1
	case "create_tasks", "confirm_draft", "move_task", "task_action", "send_back", "set_deps", "reassign_task", "start_investigation", "heal_dispatch", "request_plan":
		return 3
	case "record_constraint", "ask_decision", "remember", "propose_tasks":
		return 2
	}
	return 1
}

// liveBody is the progress card for live steps: done closes it, with the turn's summary or notice.
func liveBody(actions []string, writing, interrupted, done bool, summary, notice string) map[string]any {
	st := liveSteps(actions, writing, interrupted)
	if done && !interrupted {
		for _, x := range st {
			x["state"] = "done"
		}
		st = append(st, map[string]string{"label": "写回复", "state": "done"})
	}
	b := map[string]any{"steps": st, "done": done}
	if notice != "" {
		summary = notice
	}
	if summary != "" {
		b["summary"] = summary
	}
	return b
}

func progressBody(active int, summary, notice string) map[string]any {
	// done closes the live indicator, even if writing ended early.
	done := active == len(steps)
	if notice != "" {
		summary = notice
	}
	st := make([]map[string]string, len(steps))
	for i, l := range steps {
		state := "todo"
		switch {
		case notice != "" && i == writeStep:
			state = "interrupted"
		case done || i < active:
			state = "done"
		case i == active:
			state = "active"
		}
		st[i] = map[string]string{"label": l, "state": state}
	}
	b := map[string]any{"steps": st, "done": done}
	if summary != "" {
		b["summary"] = summary
	}
	return b
}

func failureText(err error) (text, detail string) {
	var se *provider.SetupError
	if errors.As(err, &se) {
		return se.Message, ""
	}
	detail = strings.TrimSpace(err.Error())
	var he *provider.HTTPError
	if errors.As(err, &he) && strings.Contains(he.Body, "reasoning_content") {
		// A validation error may echo private fields from the submitted request.
		detail = fmt.Sprintf("model API returned %d", he.Status)
	}
	if errors.As(err, &he) && he.Status == 429 {
		return "我这边的模型现在被限流或额度用完了，过一会儿再试，也可以在 PM 的 bot 卡片里换个 API 引擎或设个备用引擎。", detail
	}
	if errors.As(err, &he) && (he.Status == 401 || he.Status == 403) {
		return "我这边的模型鉴权没通过，你到「设置 → 引擎」检查一下 PM 用的 API 引擎的 Key 和模型。", detail
	}
	if errors.As(err, &he) && he.Status == 400 {
		return "我发给模型的请求被拒绝了，原消息已保留。", detail
	}
	return "我这次没能收到模型的回复，原消息已保留。", detail
}

func (a *Agent) pmBot(projectID string) *model.Bot {
	bots, _ := a.Store.Bots(projectID)
	for i := range bots {
		if bots[i].Role == "pm" {
			return &bots[i]
		}
	}
	return nil
}

func (a *Agent) setPM(b *model.Bot, status, activity string) {
	if b != nil {
		a.Store.SetBotActivity(b.ID, status, activity)
	}
}

// noteToBot: "@bot …" in a group becomes an addition to that bot's current task, copied to PM.
func (a *Agent) noteToBot(projectID, conv, botID, text string) error {
	b, err := a.Store.Bot(botID)
	if err != nil {
		return err
	}
	tasks, _ := a.Store.Tasks(projectID)
	var target *model.Task
	for i := range tasks {
		t := &tasks[i]
		if t.BotID == botID && t.State != "done" && t.State != "canceled" {
			// The task it is working on right now comes first: that run can take the message.
			working := func(x *model.Task) bool { return isWorkingState(x.State) }
			if target == nil || working(t) && !working(target) || working(t) == working(target) && t.UpdatedAt > target.UpdatedAt {
				target = t
			}
		}
	}
	if target == nil {
		_, err := a.Store.PostMessage(conv, "pm", "text", map[string]any{"text": fmt.Sprintf("%s 现在手上没有任务，这条我先记下。要做新的事，直接跟我说就行。", b.Name), "to": "user"})
		return err
	}
	// A bot working on it right now gets it in this run, if its engine takes input while it works.
	steer, err := a.Store.SteerTask(target.ID, text, "user")
	if err != nil {
		return err
	}
	if steer.RunID != "" {
		_, err = a.Store.PostMessage(conv, "pm", "event", map[string]any{"text": fmt.Sprintf("已经插话给 @%s，%s 正在跑的这一轮就会看到", b.Name, target.ID), "taskId": target.ID, "to": botID})
		return err
	}
	if err := a.Store.AddTaskNote(target.ID, text); err != nil {
		return err
	}
	why := map[string]string{
		store.SteerEngine: "它用的引擎不支持运行中插话，",
		store.SteerLimit:  fmt.Sprintf("这一轮已经插了 %d 次，", store.MaxSteersPerRun),
	}[steer.Reason]
	_, err = a.Store.PostMessage(conv, "pm", "event", map[string]any{"text": fmt.Sprintf("%s我把这条作为 %s 的补充说明交给 @%s 了，下次运行就会带上", why, target.ID, b.Name), "taskId": target.ID, "to": botID})
	return err
}

func truncate(s string, n int) string {
	r := []rune(strings.TrimSpace(s))
	if len(r) <= n {
		return string(r)
	}
	return string(r[:n]) + "…"
}

func jsonText(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// isWorkingState: a bot is running this task now.
func isWorkingState(state string) bool {
	switch state {
	case "designing", "planning", "contracting", "developing", "investigating":
		return true
	}
	return false
}
