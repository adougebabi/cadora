package pm

import (
	"reflect"
	"strings"
	"testing"

	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

func checkDraftDispatch(t *testing.T, st *store.Store, id, state, question string, ids []any) *model.Message {
	t.Helper()
	messages, err := st.Messages("pm:demo")
	if err != nil {
		t.Fatal(err)
	}
	var draft *model.Message
	cards := 0
	for _, m := range messages {
		if m.Author != "pm" || m.Body["decisionId"] != id {
			continue
		}
		cards++
		if m.Kind == "text" {
			draft = &m
		}
		if m.Body["draftState"] != state || !reflect.DeepEqual(m.Body["taskIds"], ids) {
			t.Fatalf("draft links and state: %+v", m)
		}
		if question != "" && m.Body["question"] != question {
			t.Fatalf("question: %+v", m)
		}
		options := m.Body["options"].([]any)
		if (len(options) == 0) != (state == "created") {
			t.Fatalf("incorrect card options: %+v", m)
		}
	}
	if cards != 2 || draft == nil {
		t.Fatalf("missing draft or decision card for %s", id)
	}
	inbox, err := st.Inbox()
	if err != nil {
		t.Fatal(err)
	}
	pending := false
	for _, item := range inbox {
		if item.ID == "decision:"+id {
			pending = true
			if question != "" && item.Title != question {
				t.Fatalf("wrong pending item: %+v", item)
			}
		}
	}
	if pending != (state == "open") {
		t.Fatalf("wrong inbox state for %s: %+v", id, inbox)
	}
	return draft
}

func TestDirectDispatchClosesMatchingDraft(t *testing.T) {
	for _, name := range []string{"same request", "explicit draft", "quote draft", "quote request"} {
		t.Run(name, func(t *testing.T) {
			st, _ := opsSetup(t)
			msg, err := st.PostMessage("pm:demo", "user", "text", map[string]any{"text": "调整账单导出"})
			if err != nil {
				t.Fatal(err)
			}
			tools := toolset(st, "demo", msg.ID)
			tasks := []map[string]any{
				{"title": "导出账单", "brief": "导出当前月份", "criteria": []string{"当导出时，应生成 CSV"}},
				{"title": "筛选账单", "design": true, "criteria": []string{"当选择月份时，应更新账单"}},
			}
			draft := call(t, tools, "propose_tasks", map[string]any{"summary": "先做两项", "no_journey_reason": "两项互不相关", "tasks": tasks})
			decision := draft["decision"].(string)
			args := map[string]any{"direct_reason": "直接建", "no_journey_reason": "两项互不相关", "tasks": tasks}
			switch name {
			case "explicit draft":
				tools = toolset(st, "demo", "")
				args["draft"] = draft["draft"]
			case "quote draft", "quote request":
				quoted := msg.ID
				if name == "quote draft" {
					quoted = draft["draft"].(string)
				}
				reply, err := st.PostUserReply("pm:demo", "直接建", "", nil, quoted)
				if err != nil {
					t.Fatal(err)
				}
				tools = toolset(st, "demo", reply.ID)
			}
			res := call(t, tools, "create_tasks", args)
			created, ok := res["created"].([]any)
			if res["error"] != nil || !ok || len(created) != 2 {
				t.Fatalf("dispatch: %v", res)
			}
			ids := []any{created[0].(map[string]any)["ID"], created[1].(map[string]any)["ID"]}
			checkDraftDispatch(t, st, decision, "created", "", ids)
			replayed, reply, err := st.DecideWithReply(decision, "build")
			want := []string{ids[0].(string), ids[1].(string)}
			if err != nil || reply != nil || !reflect.DeepEqual(replayed.TaskIDs, want) {
				t.Fatalf("old card should return its tasks without redispatch: %+v, %+v, %v", replayed, reply, err)
			}
			a := New(st, provider.Mock{})
			if state := a.draftState("pm:demo"); strings.Contains(state, "等他确认") {
				t.Fatalf("reopened session sees a pending draft: %s", state)
			}
			before := taskCount(t, st)
			tools = toolset(st, "demo", "")
			res = call(t, tools, "confirm_draft", map[string]any{"draft": draft["draft"]})
			replayedTasks, ok := res["created"].([]any)
			if !ok || len(replayedTasks) != len(ids) || taskCount(t, st) != before {
				t.Fatalf("confirm after reopening should return the saved dispatch: %v", res)
			}
			for i, item := range replayedTasks {
				if item.(map[string]any)["ID"] != ids[i] {
					t.Fatalf("wrong task returned after reopening: %v", res)
				}
			}
		})
	}
}

func TestDirectDispatchLeavesRemainingDraftTasks(t *testing.T) {
	st, _ := opsSetup(t)
	tools := toolset(st, "demo", "")
	tasks := []map[string]any{
		{"title": "创建账单接口", "criteria": []string{"当查询账单时，应返回当前月份"}},
		{"title": "核对账单字段", "deps": []string{"创建账单接口"}, "criteria": []string{"当读取账单时，应包括折扣金额"}},
	}
	draft := call(t, tools, "propose_tasks", map[string]any{"summary": "提供账单数据", "no_journey_reason": "互不相关", "tasks": tasks})
	decision := draft["decision"].(string)
	stale, err := st.PMDraftByDecision("demo", decision)
	if err != nil || stale == nil {
		t.Fatalf("open draft: %v", err)
	}
	res := call(t, tools, "create_tasks", map[string]any{"draft": draft["draft"], "tasks": tasks[:1]})
	covered := res["created"].([]any)[0].(map[string]any)["ID"].(string)
	m := checkDraftDispatch(t, st, decision, "open", "先按这 1 个任务开工吗？", []any{covered})
	if detail := m.Body["detail"].(string); strings.Contains(detail, "1. 创建账单接口") || !strings.Contains(detail, "核对账单字段") {
		t.Fatalf("remaining draft detail: %s", detail)
	}
	if out, _ := tools.buildDraft(stale); !strings.Contains(out, "已更新") || taskCount(t, st) != 1 {
		t.Fatalf("stale draft dispatch did not roll back: %s", out)
	}
	_, reply, err := st.DecideWithReply(decision, "build")
	if err != nil {
		t.Fatal(err)
	}
	a := New(st, provider.Mock{})
	a.Handle(reply)
	a.Wait()
	all, err := st.Tasks("demo")
	if err != nil || len(all) != 2 {
		t.Fatalf("expected just two dev tasks: %v %v", all, err)
	}
	var remaining model.Task
	for _, task := range all {
		if task.ID != covered {
			remaining = task
		}
	}
	if remaining.Title != "核对账单字段" || !reflect.DeepEqual(remaining.Deps, []string{covered}) {
		t.Fatalf("remaining task did not reuse original dependency: %+v", remaining)
	}
	checkDraftDispatch(t, st, decision, "created", "", []any{covered, remaining.ID})
}

func TestDirectDispatchLeavesUnverifiedDraftsOpen(t *testing.T) {
	for _, scenario := range []string{"other request", "multiple drafts", "similar title", "different criteria", "different design", "ambiguous match", "existing duplicate"} {
		t.Run(scenario, func(t *testing.T) {
			st, _ := opsSetup(t)
			tools := toolset(st, "demo", "request")
			entry := map[string]any{"title": "导出财务账单", "criteria": []string{"当导出时，应生成 CSV"}}
			draft := call(t, tools, "propose_tasks", map[string]any{"summary": "导出用 CSV", "tasks": []any{entry}})
			decision := draft["decision"].(string)
			actual := map[string]any{"title": entry["title"], "criteria": entry["criteria"]}
			args := map[string]any{"tasks": []any{actual}}
			switch scenario {
			case "other request":
				tools = toolset(st, "demo", "different")
			case "multiple drafts":
				other := toolset(st, "demo", "different")
				other.conv = "group:demo"
				call(t, other, "propose_tasks", map[string]any{"summary": "另一份草案", "tasks": []any{entry}})
			case "similar title":
				actual["title"] = "导出财务账单汇总"
			case "different criteria":
				actual["criteria"] = []string{"当导出时，应生成 PDF"}
				args["draft"] = draft["draft"]
			case "different design":
				actual["design"] = true
				args["direct_reason"] = "直接派工"
				args["draft"] = draft["draft"]
			case "ambiguous match":
				actual["duplicate_ok"] = true
				args["tasks"] = []any{actual, actual}
				args["no_journey_reason"] = "两项互不相关"
			case "existing duplicate":
				other := toolset(st, "demo", "different")
				call(t, other, "create_tasks", map[string]any{"tasks": []any{
					map[string]any{"title": entry["title"], "criteria": []string{"当导出时，应生成 PDF"}},
				}})
			}
			res := call(t, tools, "create_tasks", args)
			if res["error"] != nil {
				t.Fatalf("direct dispatch: %v", res)
			}
			messages, err := st.Messages("pm:demo")
			if err != nil {
				t.Fatal(err)
			}
			for _, m := range messages {
				if m.Body["decisionId"] == decision && (m.Body["resolved"] != nil || m.Body["taskIds"] != nil || len(m.Body["options"].([]any)) != 2) {
					t.Fatalf("unverified dispatch altered draft: %+v", m)
				}
			}
			if m, err := st.PMDraftByDecision("demo", decision); err != nil || m == nil {
				t.Fatalf("draft no longer available: %+v, %v", m, err)
			}
		})
	}
}

func TestDraftConfirmationRetainsUnmatchedRemainingTask(t *testing.T) {
	st, _ := opsSetup(t)
	tools := toolset(st, "demo", "")
	tasks := []map[string]any{
		{"title": "导出账单", "criteria": []string{"当导出账单时，应生成 CSV"}},
		{"title": "筛选付款方式", "criteria": []string{"当筛选时，应包含现金付款"}},
	}
	draft := call(t, tools, "propose_tasks", map[string]any{"summary": "调整账单", "no_journey_reason": "两项互不相关", "tasks": tasks})
	decision := draft["decision"].(string)
	res := call(t, tools, "create_tasks", map[string]any{"draft": draft["draft"], "tasks": tasks[:1]})
	covered := res["created"].([]any)[0].(map[string]any)["ID"]
	call(t, tools, "create_tasks", map[string]any{"tasks": []any{
		map[string]any{"title": "筛选付款方式", "criteria": []string{"当筛选时，应包含信用卡"}},
	}})
	_, reply, err := st.DecideWithReply(decision, "build")
	if err != nil {
		t.Fatal(err)
	}
	a := New(st, provider.Mock{})
	a.Handle(reply)
	a.Wait()
	checkDraftDispatch(t, st, decision, "open", "先按这 1 个任务开工吗？", []any{covered})
	if n := taskCount(t, st); n != 2 {
		t.Fatalf("confirmation created an unexpected task: %d", n)
	}
}
