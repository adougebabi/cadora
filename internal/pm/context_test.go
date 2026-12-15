package pm

import (
	"reflect"
	"strings"
	"testing"
	"time"

	"cadora/internal/provider"
	"cadora/internal/store"
)

func buildContext(t *testing.T, a *Agent) []provider.Message {
	t.Helper()
	msgs, err := a.context("demo", "pm:demo")
	if err != nil {
		t.Fatal(err)
	}
	return msgs
}

// historyStart is the index of the first chat message (or the state block when there is no history yet):
// everything before it is the cacheable prefix.
func historyStart(msgs []provider.Message) int {
	for i, m := range msgs {
		if m.Role != "system" || strings.HasPrefix(m.Content, "## 进行中的任务") {
			return i
		}
	}
	return len(msgs)
}

// The turn-to-turn state (open tasks, decisions, progress, summary) sits after the history, right
// before the newest user message, so the prompt and history in front of it stay byte-identical.
func TestContextKeepsStablePrefixAndPutsStateLast(t *testing.T) {
	st, _ := opsSetup(t)
	a := New(st, provider.Mock{})
	st.AddConstraint("demo", "必须支持深色模式", "")

	if _, err := st.PostUserMessage("pm:demo", "设置页的通知开关点了没反应", ""); err != nil {
		t.Fatal(err)
	}
	turn1 := buildContext(t, a)

	// C1: history in the middle, state block right before the newest user message.
	n := len(turn1)
	if turn1[n-1].Role != "user" || turn1[n-1].Content != "设置页的通知开关点了没反应" {
		t.Fatalf("last message = %+v", turn1[n-1])
	}
	state := turn1[n-2]
	if state.Role != "system" || !strings.HasPrefix(state.Content, "## 进行中的任务（按队列顺序）\n") {
		t.Fatalf("state block = %+v", state)
	}
	if turn1[0].Content != systemPrompt || !strings.Contains(turn1[1].Content, "## 团队") || !strings.Contains(turn1[1].Content, "必须支持深色模式") {
		t.Fatalf("stable prefix = %+v", turn1[:2])
	}
	for _, h := range []string{"## 进行中的任务", "## 等他拍板的事", "## 你最近做过的事", "## 之前对话的摘要"} {
		if strings.Contains(turn1[1].Content, h) {
			t.Fatalf("%s leaked into the stable prefix", h)
		}
	}

	// PM answers, the task state changes, then the person says something new.
	st.PostMessage("pm:demo", "pm", "text", map[string]any{"text": "建了任务"})
	task, err := st.CreateTask("demo", store.NewTask{Title: "修通知开关", Bot: "demo-dev-1"})
	if err != nil {
		t.Fatal(err)
	}
	st.LogProgress("demo", "建了任务 "+task.ID)
	st.SaveSummary("demo", "他在修设置页", 0)
	if _, err := st.PostUserMessage("pm:demo", "顺便把文案也改一下", ""); err != nil {
		t.Fatal(err)
	}
	turn2 := buildContext(t, a)

	// C2: everything before the first history message is byte-identical.
	h1, h2 := historyStart(turn1), historyStart(turn2)
	if h1 != 2 || h2 != 2 || !reflect.DeepEqual(turn1[:h1], turn2[:h2]) {
		t.Fatalf("prefix changed:\n%+v\n%+v", turn1[:h1], turn2[:h2])
	}

	// C3: apart from the old state block and the new turn, turn 2 extends turn 1 unchanged.
	m := len(turn2)
	if !reflect.DeepEqual(turn2[:n-2], turn1[:n-2]) {
		t.Fatalf("history before the state block changed")
	}
	if !reflect.DeepEqual(turn2[n-2], turn1[n-1]) {
		t.Fatalf("previous user message moved: %+v", turn2[n-2])
	}
	if turn2[m-1].Content != "顺便把文案也改一下" || turn2[m-2].Role != "system" {
		t.Fatalf("tail = %+v", turn2[m-2:])
	}
	for _, want := range []string{task.ID, "## 你最近做过的事"} {
		if !strings.Contains(turn2[m-2].Content, want) {
			t.Fatalf("state block misses %q: %s", want, turn2[m-2].Content)
		}
	}
	// A summary written mid-window waits for the window to move (TestNewerMemoryWaitsForTheWindow).
	for _, msg := range turn2 {
		if strings.Contains(msg.Content, "他在修设置页") {
			t.Fatalf("summary shown before the window moved: %+v", msg)
		}
	}
	for _, msg := range turn2[:m-2] {
		if strings.Contains(msg.Content, task.ID) {
			t.Fatalf("task state outside the state block: %+v", msg)
		}
	}
}

// Only the task state changes between two builds of the same conversation: the lists differ in the state
// block alone.
func TestContextOnlyStateBlockChangesWithTasks(t *testing.T) {
	st, _ := opsSetup(t)
	a := New(st, provider.Mock{})
	st.PostUserMessage("pm:demo", "加个导出按钮", "")
	st.PostMessage("pm:demo", "pm", "text", map[string]any{"text": "好"})
	st.PostUserMessage("pm:demo", "导出成 CSV", "")
	before := buildContext(t, a)
	if _, err := st.CreateTask("demo", store.NewTask{Title: "导出 CSV", Bot: "demo-dev-1"}); err != nil {
		t.Fatal(err)
	}
	after := buildContext(t, a)
	n := len(before)
	if len(after) != n || before[n-2].Content == after[n-2].Content {
		t.Fatalf("state block did not change")
	}
	if !reflect.DeepEqual(before[:n-2], after[:n-2]) || !reflect.DeepEqual(before[n-1], after[n-1]) {
		t.Fatalf("messages besides the state block changed")
	}
}

// A long conversation: the history window's start moves in jumps of HistoryStep, so between jumps each
// turn's request starts with the previous turn's request (minus its state block) byte for byte.
func TestHistoryWindowOnlyGrowsBetweenJumps(t *testing.T) {
	st, _ := opsSetup(t)
	a := New(st, provider.Mock{})
	say := func(i int) {
		st.PostUserMessage("pm:demo", "第"+string(rune('A'+i%26))+"件事", "")
		st.PostMessage("pm:demo", "pm", "text", map[string]any{"text": "好，记下了"})
	}
	for i := 0; i < 10; i++ { // 20 messages: past RecentMessages
		say(i)
	}
	prev := buildContext(t, a)
	stable, jumps := 0, 0
	for i := 10; i < 40; i++ {
		say(i)
		cur := buildContext(t, a)
		if n := len(cur) - 3; n < RecentMessages || n >= RecentMessages+HistoryStep {
			t.Fatalf("history holds %d messages", n)
		}
		// prev up to its state block (the last two messages are the state block and the newest message) is
		// the cacheable part.
		if reflect.DeepEqual(cur[:len(prev)-2], prev[:len(prev)-2]) {
			stable++
		} else {
			jumps++
		}
		prev = cur
	}
	if jumps == 0 || stable < 6*jumps {
		t.Fatalf("stable turns = %d, jumps = %d", stable, jumps)
	}
}

// Facts, constraints and the summary recorded after the window's start last moved are shown in the state
// block (facts and constraints) or not yet (summary); when the window moves they join the stable prefix,
// which then stays the same again until the next move.
func TestNewerMemoryWaitsForTheWindow(t *testing.T) {
	st, _ := opsSetup(t)
	a := New(st, provider.Mock{})
	clock := time.Date(2026, 12, 15, 10, 0, 0, 0, time.UTC)
	st.Now = func() time.Time { clock = clock.Add(time.Second); return clock }
	say := func(i int) {
		st.PostUserMessage("pm:demo", "第"+string(rune('A'+i%26))+"件事", "")
		st.PostMessage("pm:demo", "pm", "text", map[string]any{"text": "好，记下了"})
	}
	for i := 0; i < 12; i++ { // 24 messages: the window has moved once
		say(i)
	}
	before := buildContext(t, a)
	if _, err := st.Remember("demo", "线上部署在 2 号机", nil, "", "pm", false); err != nil {
		t.Fatal(err)
	}
	st.AddConstraint("demo", "不要动登录页", "")
	st.SaveSummary("demo", "他在整理设置页", 0)
	say(12)
	cur := buildContext(t, a)
	h := historyStart(cur)
	if !reflect.DeepEqual(before[:historyStart(before)], cur[:h]) {
		t.Fatalf("prefix changed mid-window:\n%+v\n%+v", before[:historyStart(before)], cur[:h])
	}
	state := stateBlock(cur)
	for _, want := range []string{"## 他刚说过的约束（原话）\n- 不要动登录页", "## 刚记下的项目记忆\n- 线上部署在 2 号机"} {
		if !strings.Contains(state, want) {
			t.Fatalf("state block misses %q: %s", want, state)
		}
	}
	if strings.Contains(state, "他在整理设置页") {
		t.Fatalf("summary shown mid-window: %s", state)
	}

	for i := 13; i < 20; i++ { // past the next move (32 + 16 messages)
		say(i)
	}
	cur = buildContext(t, a)
	h = historyStart(cur)
	prefix := ""
	for _, m := range cur[:h] {
		prefix += m.Content
	}
	for _, want := range []string{"线上部署在 2 号机", "不要动登录页", "## 之前对话的摘要\n他在整理设置页"} {
		if !strings.Contains(prefix, want) {
			t.Fatalf("prefix misses %q after the window moved", want)
		}
	}
	if state := stateBlock(cur); strings.Contains(state, "刚记下") || strings.Contains(state, "刚说过") {
		t.Fatalf("state block still lists them: %s", state)
	}
}

// stateBlock is this turn's state: the last system message.
func stateBlock(msgs []provider.Message) string {
	for i := len(msgs) - 1; i >= 0; i-- {
		if msgs[i].Role == "system" {
			return msgs[i].Content
		}
	}
	return ""
}
