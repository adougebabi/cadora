package pm

import "testing"

func TestToolActivityAndLiveSteps(t *testing.T) {
	for name, want := range map[string]string{
		`view_prototype|{"id":"t-532"}`:              "看看 T-532 的原型",
		`task_action|{"id":"T-9","action":"cancel"}`: "取消 T-9",
		`diagnose_dispatch|{}`:                       "查一下派工状态",
		`send_back|{"id":"T-532","notes":[]}`:        "打回 T-532",
		`recall|{"query":"部署在哪"}`:                    "翻翻项目记忆：部署在哪",
	} {
		var tool, args string
		for i := range name {
			if name[i] == '|' {
				tool, args = name[:i], name[i+1:]
				break
			}
		}
		if got := toolActivity(tool, args); got != want {
			t.Errorf("%s: %q, want %q", name, got, want)
		}
	}
	acts := []string{"a", "b", "c", "d", "e", "f", "g", "h"}
	st := liveSteps(acts, false, false)
	if st[0]["label"] != "前面还看了 2 处" || st[len(st)-1]["label"] != "h" || st[len(st)-1]["state"] != "active" {
		t.Fatalf("steps: %v", st)
	}
	if w := liveSteps(acts[:2], true, false); w[len(w)-1]["label"] != "在写回复" || w[len(w)-1]["state"] != "active" || w[1]["state"] != "done" {
		t.Fatalf("writing: %v", w)
	}
	done := liveBody(acts[:2], false, false, true, "处理完了", "")
	for _, s := range done["steps"].([]map[string]string) {
		if s["state"] != "done" {
			t.Fatalf("done card has unfinished steps: %v", done)
		}
	}
}
