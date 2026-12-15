package store_test

import (
	"strings"
	"testing"

	"cadora/internal/store"
)

// A one-device task that touches a shared page gets a criterion that the other device is unchanged; the
// label stays as given. Device-specific paths, back-end paths and two-device tasks get none.
func TestOtherEndGuard(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	create := func(in store.NewTask) []string {
		t.Helper()
		in.Bot = "demo-dev-1"
		task, err := s.CreateTask("demo", in)
		if err != nil {
			t.Fatal(err)
		}
		var texts []string
		for _, c := range task.Criteria {
			texts = append(texts, c.ID+" "+c.Text)
		}
		if strings.Join(task.Labels, " ") == "" {
			t.Fatalf("labels lost: %+v", task)
		}
		return texts
	}

	got := create(store.NewTask{Title: "PC 页头统一", Labels: []string{"PC"}, Areas: []string{"web/src/pages/pm.tsx", "web/src/pages/inbox.tsx"}})
	if len(got) != 2 || !strings.HasPrefix(got[1], "C2 ") || !strings.Contains(got[1], "手机端（390、500 宽度）") || !strings.Contains(got[1], "web/src/pages/pm.tsx、web/src/pages/inbox.tsx") {
		t.Fatalf("PC task on shared pages: %q", got)
	}
	got = create(store.NewTask{Title: "手机底部导航", Platform: "mobile", Areas: []string{"web/src/components/task/index.tsx"}})
	if len(got) != 2 || !strings.Contains(got[1], "PC端（1280、1440 宽度）") {
		t.Fatalf("phone task on a shared component: %q", got)
	}
	for _, in := range []store.NewTask{
		{Title: "PC 专属", Labels: []string{"PC"}, Areas: []string{"web/src/desktop/sidebar.tsx"}},
		{Title: "后端", Labels: []string{"PC"}, Areas: []string{"internal/store/runs.go"}},
		{Title: "两端", Areas: []string{"web/src/pages/pm.tsx"}},
	} {
		if got := create(in); len(got) != 1 {
			t.Errorf("%s: no guard expected, got %q", in.Title, got)
		}
	}
}
