package store_test

import (
	"testing"
)

func TestMemoryRememberRecall(t *testing.T) {
	st := open(t)
	if _, err := st.CreateProject("demo", "Demo", "file:///none.git", "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := st.Remember("demo", "companion-chat 线上部署在腾讯云那台，docker compose 在 /srv/companion", []string{"部署"}, "", "pm", false); err != nil {
		t.Fatal(err)
	}
	st.Remember("demo", "测试账号叫 qa01", nil, "", "pm", false)
	if _, err := st.Remember("demo", "数据库密码是 hunter2abc", nil, "", "pm", false); err == nil {
		t.Fatal("a password must be refused")
	}
	if _, err := st.Remember("demo", "key sk-abcdefghijklmnopqrstuv", nil, "", "pm", false); err == nil {
		t.Fatal("an API key must be refused")
	}
	got, _ := st.Recall("demo", "线上环境老是超时", 5)
	if len(got) != 1 || got[0].Tags[0] != "部署" {
		t.Fatalf("recall = %+v", got)
	}
	if got, _ := st.Recall("demo", "/srv/companion", 5); len(got) != 1 {
		t.Fatalf("recall by path = %+v", got)
	}
	// Facts are not constraints, and a suggested fact does not count until confirmed.
	if cs, _ := st.Constraints("demo"); len(cs) != 0 {
		t.Fatalf("constraints = %+v", cs)
	}
	m, _ := st.Remember("demo", "日志用 docker logs companion-api 看", nil, "", "investigate", true)
	if fs, _ := st.Facts("demo", 10); len(fs) != 2 {
		t.Fatalf("facts = %+v", fs)
	}
	if err := st.SetMemoryState("demo", m.ID, "active"); err != nil {
		t.Fatal(err)
	}
	if fs, _ := st.Facts("demo", 10); len(fs) != 3 {
		t.Fatalf("facts after confirm = %+v", fs)
	}
	st.SetMemoryState("demo", m.ID, "deleted")
	if all, _ := st.Memories("demo"); len(all) != 2 {
		t.Fatalf("memories after delete = %+v", all)
	}
}
