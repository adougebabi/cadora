package pm_test

import (
	"strings"
	"testing"

	"cadora/internal/provider"
)

// A design-first request becomes a draft and a 「按这个建 / 我再改改」card; nothing is built until the person
// picks 「按这个建」, and the same draft is never built twice.
func TestDraftIsBuiltOnlyWhenAgreed(t *testing.T) {
	st, a := setup(t, provider.Mock{})
	say(t, st, a, "pm:demo", "加一个收藏夹页面，能看到收藏的消息", "")
	if tasks, _ := st.Tasks("demo"); len(tasks) != 0 {
		t.Fatalf("built before he agreed: %+v", tasks)
	}
	ms, _ := st.Messages("pm:demo")
	var draftID, decisionID string
	for _, m := range ms {
		if m.Body["draftState"] == "open" {
			draftID = m.ID
			if d, _ := m.Body["detail"].(string); !strings.Contains(d, "先出原型") {
				t.Fatalf("draft detail should list the tasks: %q", d)
			}
		}
		if m.Kind == "decision" {
			decisionID, _ = m.Body["decisionId"].(string)
		}
	}
	if draftID == "" || decisionID == "" {
		t.Fatalf("want a draft message and a decision card, got %+v", ms)
	}

	_, reply, err := st.DecideWithReplyAs(decisionID, "build", "")
	if err != nil || reply == nil {
		t.Fatalf("decide: %v %v", reply, err)
	}
	a.Handle(reply)
	a.Wait()
	tasks, _ := st.Tasks("demo")
	if len(tasks) != 2 {
		t.Fatalf("want the design task and the dev task, got %+v", tasks)
	}
	ms, _ = st.Messages("pm:demo")
	for _, m := range ms {
		if m.ID == draftID && m.Body["draftState"] != "created" {
			t.Fatalf("draft state = %v", m.Body["draftState"])
		}
	}

	say(t, st, a, "pm:demo", "按这个建", "")
	if again, _ := st.Tasks("demo"); len(again) != 2 {
		t.Fatalf("the draft was built twice: %+v", again)
	}
}

// 「我再改改」builds nothing; the draft stays open for PM to revise.
func TestDraftEditBuildsNothing(t *testing.T) {
	st, a := setup(t, provider.Mock{})
	say(t, st, a, "pm:demo", "加一个收藏夹页面", "")
	ms, _ := st.Messages("pm:demo")
	var decisionID string
	for _, m := range ms {
		if m.Kind == "decision" {
			decisionID, _ = m.Body["decisionId"].(string)
		}
	}
	_, reply, err := st.DecideWithReplyAs(decisionID, "edit", "")
	if err != nil {
		t.Fatal(err)
	}
	a.Handle(reply)
	a.Wait()
	if tasks, _ := st.Tasks("demo"); len(tasks) != 0 {
		t.Fatalf("「我再改改」must not build: %+v", tasks)
	}
}
