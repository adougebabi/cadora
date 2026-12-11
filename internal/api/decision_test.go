package api_test

import (
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"testing"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/seed"
	"cadora/internal/store"
)

// Picking an option on a question PM asked is the person's answer: it lands in the PM chat and PM is woken.
func TestPMDecisionWakesPM(t *testing.T) {
	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	dir := t.TempDir()
	if err := seed.Demo(st, dir); err != nil {
		t.Fatal(err)
	}
	st.SetPassword("me", "correct horse battery")
	var woke []*model.Message
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: dir, OnUserMessage: func(m *model.Message) { woke = append(woke, m) }}).Handler(nil))
	defer srv.Close()
	jar, _ := cookiejar.New(nil)
	c := &client{t: t, base: srv.URL, http: &http.Client{Jar: jar}}
	c.login()

	d, err := st.AskDecision("cc", "", "两个槽为什么只跑一个？", []model.Option{{Label: "建任务"}, {Label: "只查询"}, {Label: "先不动"}})
	if err != nil {
		t.Fatal(err)
	}
	if code, body, _ := c.do("POST", "/api/v1/decisions/"+d.ID+"/choose", `{"option":"o2"}`); code != 200 {
		t.Fatalf("choose = %d %v", code, body)
	}
	if len(woke) != 1 || woke[0].ConversationID != "pm:cc" || woke[0].Body["text"] != "我选「只查询」" {
		t.Fatalf("PM was not handed the answer: %+v", woke)
	}

	// A flow decision (the demo's D-7) acts on its own and does not post for the person.
	woke = nil
	if code, _, _ := c.do("POST", "/api/v1/decisions/D-7/choose", `{"option":"spike"}`); code != 200 {
		t.Fatal("choose D-7")
	}
	if len(woke) != 0 {
		t.Fatalf("flow decision woke PM: %+v", woke)
	}
}
