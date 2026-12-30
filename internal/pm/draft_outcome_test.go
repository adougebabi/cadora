package pm

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

// clickBuild confirms a draft through its card button and returns PM's reply.
func clickBuild(t *testing.T, st *store.Store, decision string) model.Message {
	t.Helper()
	_, click, err := st.DecideWithReply(decision, "build")
	if err != nil || click == nil {
		t.Fatalf("click: %v, %v", click, err)
	}
	a := New(st, provider.Mock{})
	a.Handle(click)
	a.Wait()
	msgs, err := st.Messages("pm:demo")
	if err != nil {
		t.Fatal(err)
	}
	m := msgs[len(msgs)-1]
	if m.Author != "pm" {
		t.Fatalf("no PM reply after click: %+v", m)
	}
	return m
}

func assertNoToolText(t *testing.T, m model.Message) {
	t.Helper()
	raw, _ := json.Marshal([]any{m.Body["text"], m.Body["detail"]})
	for _, bad := range []string{"task_action", "duplicate_ok", `\"created\"`, "notCreated"} {
		if strings.Contains(string(raw), bad) {
			t.Fatalf("reply shows tool output %q: %s", bad, raw)
		}
	}
}

func TestDraftConfirmReportsExistingAndCreated(t *testing.T) {
	st, _ := opsSetup(t)
	tl := toolset(st, "demo", "")
	titles := []string{"导出账单", "首页加载慢", "设置页暗色模式", "登录页记住我"}
	var items []map[string]any
	for _, title := range titles {
		items = append(items, map[string]any{"title": title, "criteria": []string{"当打开时，应可用"}})
	}
	call(t, tl, "propose_tasks", map[string]any{"no_journey_reason": "互不相关", "summary": "四项改进", "tasks": items})
	first := call(t, tl, "confirm_draft", map[string]any{})
	var ids []string
	for _, c := range first["created"].([]any) {
		ids = append(ids, c.(map[string]any)["ID"].(string))
	}
	if len(ids) != 4 {
		t.Fatalf("setup: %v", first)
	}

	// C1: every item already exists.
	d := call(t, tl, "propose_tasks", map[string]any{"no_journey_reason": "互不相关", "summary": "再做一遍", "tasks": items})
	reply := clickBuild(t, st, d["decision"].(string))
	want := "这 4 项已经建过，这次没有重复建：" + strings.Join(ids, "、") + "。"
	if reply.Body["text"] != want || reply.Body["detail"] != nil {
		t.Fatalf("all existing reply: %v", reply.Body)
	}
	assertNoToolText(t, reply)
	card, err := st.PMDraftByDecision("demo", d["decision"].(string))
	if err != nil || card == nil {
		t.Fatal(err)
	}
	if got, _ := json.Marshal(card.Body["existingTaskIds"]); string(got) != mustJSON(ids) {
		t.Fatalf("card existing tasks: %s", got)
	}
	replayed, _, err := st.DecideWithReply(d["decision"].(string), "build")
	if err != nil || replayed.PMAnswer == nil || !reflect.DeepEqual(replayed.ExistingTaskIDs, ids) {
		t.Fatalf("replayed card: %+v, %v", replayed, err)
	}

	// C2: one new item alongside two existing ones.
	mixed := []map[string]any{items[0], {"title": "账单页加筛选", "criteria": []string{"当筛选时，应只显示匹配项"}}, items[1]}
	d = call(t, tl, "propose_tasks", map[string]any{"no_journey_reason": "互不相关", "summary": "补一项", "tasks": mixed})
	reply = clickBuild(t, st, d["decision"].(string))
	text, _ := reply.Body["text"].(string)
	if !strings.HasPrefix(text, "我新建了 T-") || !strings.Contains(text, "另外 2 项已经建过，这次没有重复建："+ids[0]+"、"+ids[1]) {
		t.Fatalf("mixed reply: %v", reply.Body)
	}
	assertNoToolText(t, reply)
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func TestDraftOutcomeCopy(t *testing.T) {
	cases := []struct{ out, summary, text, detail string }{
		{`{"created":[{"ID":"T-1"}]}`, "建了 T-1 并派工", "我建了 T-1 并派工。", ""},
		{`{"created":[{"ID":"T-1"}]}`, "查到这份草案已创建任务 T-1", "我查到这份草案已创建任务 T-1。", ""},
		{`{"created":[],"notCreated":[{"ID":"T-2"}],"notCreatedWhy":"用 task_action；duplicate_ok"}`, "", "这 1 项已经建过，这次没有重复建：T-2。", ""},
		{`{"error":"验收检查跑不起来：缺少脚本"}`, "", "我这次没能建任务，原因见下方。", "验收检查跑不起来：缺少脚本"},
		{`{"created":[{"ID":"T-3"}],"error":"第 2 项缺少验收标准"}`, "建了 T-3 并派工", "我建了 T-3 并派工；还有部分没建成，原因见下方。", "第 2 项缺少验收标准"},
		{`{"created":[]}`, "", "我这次没有新建任务。", ""},
	}
	for _, c := range cases {
		text, detail := draftOutcome(c.out, c.summary)
		if text != c.text || detail != c.detail {
			t.Errorf("%s: got %q / %q", c.out, text, detail)
		}
	}
}
