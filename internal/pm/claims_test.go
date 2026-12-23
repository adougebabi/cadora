package pm

import (
	"io"
	"log"
	"strings"
	"testing"

	"cadora/internal/provider"
	"cadora/internal/store"
)

func TestUnbackedClaims(t *testing.T) {
	cases := []struct {
		reply string
		done  map[string]bool
		want  int
	}{
		// T-724: only a retry was made, but the reply says the check went back to the dev bot.
		{"T-724 我自己处理了：C1 的检查打回让开发把脚本改成断言这次新增的行为；已重新排上验收。", map[string]bool{"task_action:retry": true}, 1},
		{"失败原因就是 mock 里没有对应场景。已经打回开发 bot，要求先在 web/src/mock 里造场景。", nil, 1},
		{"已经打回开发 bot，要求先造场景。", map[string]bool{"task_action:back_to_dev": true}, 0},
		{"T-744 也从 codex 改派给 claude bot 了。", nil, 1},
		{"T-744 也从 codex 改派给 claude bot 了。", map[string]bool{"reassign_task": true}, 0},
		{"要不要打回给开发？我建议打回。", nil, 0},
		{"这个任务没有打回，还在验收。", nil, 0},
		{"我新建了 T-753 补齐 mock 场景的任务。", nil, 1},
		{"我新建了 T-753 补齐 mock 场景的任务。", map[string]bool{"create_tasks": true}, 0},
		{"验收结果：C1 通过，C2 没过。", nil, 0},
	}
	for _, c := range cases {
		if got := unbackedClaims(c.reply, c.done); len(got) != c.want {
			t.Errorf("%q with %v: %+v, want %d", c.reply, c.done, got, c.want)
		}
	}
}

func TestDoneKey(t *testing.T) {
	if k := doneKey("task_action", `{"id":"T-1","action":"back_to_dev"}`); k != "task_action:back_to_dev" {
		t.Fatal(k)
	}
	if k := doneKey("send_back", `{}`); k != "send_back" {
		t.Fatal(k)
	}
}

// A reply that says the task went back to the dev bot, with no call that did it, gets one more round; the
// second round makes the call and that answer is what he sees.
func TestUnbackedClaimGetsAnotherRound(t *testing.T) {
	p := &stepModel{}
	var taskID string
	p.next = func(n int, req provider.Request) provider.Response {
		switch n {
		case 0:
			return provider.Response{Message: provider.Message{Content: "已经打回开发 bot，让它先在 mock 里造场景。"}}
		case 1:
			if last := req.Messages[len(req.Messages)-1]; last.Role != "system" || !strings.Contains(last.Content, "没有发生") {
				t.Errorf("no nudge: %+v", last)
			}
			return provider.Response{Message: provider.Message{ToolCalls: []provider.ToolCall{{ID: "b1", Type: "function",
				Function: provider.FunctionCall{Name: "task_action", Arguments: `{"id":"` + taskID + `","action":"back_to_dev","note":"在 mock 里造 todo 泳道"}`}}}}}
		}
		return provider.Response{Message: provider.Message{Content: "已经交回开发 bot，让它先在 mock 里造场景。"}}
	}
	st, sp := opsSetup(t)
	a := New(st, p)
	a.Log = log.New(io.Discard, "", 0)
	task, _ := st.CreateTask("demo", store.NewTask{Title: "看板", Bot: "demo-dev-1"})
	taskID = task.ID
	run, _ := st.NextRun(sp)
	st.FinishRun(sp, run.RunID, store.RunResult{Outcome: "succeeded", Commits: 1, FilesChanged: 1, HeadSHA: "abc"})
	msg, _ := st.PostUserMessage("pm:demo", task.ID+" 打回给开发补 mock 数据", "")
	a.Handle(msg)
	a.Wait()
	if len(p.seen) != 3 {
		t.Fatalf("model calls = %d, want 3", len(p.seen))
	}
	if got, _ := st.Task(task.ID); got.State != "ready" {
		t.Fatalf("task not handed back: %s", got.State)
	}
	texts := pmTexts(t, st)
	if len(texts) == 0 || texts[len(texts)-1].Body["text"] != "已经交回开发 bot，让它先在 mock 里造场景。" {
		t.Fatalf("reply: %+v", texts)
	}
}
