package api_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/brand"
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
	handler := (&api.Server{Store: st, Events: events.New(), DataDir: dir, OnUserMessage: func(m *model.Message) { woke = append(woke, m) }}).Handler(nil)
	session, err := st.Login("me", "correct horse battery")
	if err != nil {
		t.Fatal(err)
	}
	choose := func(id, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/v1/decisions/"+id+"/choose", strings.NewReader(body))
		req.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: session.Secret})
		req.Header.Set("X-CSRF-Token", session.CSRF)
		res := httptest.NewRecorder()
		handler.ServeHTTP(res, req)
		return res
	}

	d, err := st.AskDecision("mist-tide", "", "两个槽为什么只跑一个？", []model.Option{{Label: "建任务"}, {Label: "只查询"}, {Label: "先不动"}})
	if err != nil {
		t.Fatal(err)
	}
	if res := choose(d.ID, `{"option":"o2"}`); res.Code != 200 || !strings.Contains(res.Body.String(), `"chosenLabel":"只查询"`) || !strings.Contains(res.Body.String(), `"options":[]`) {
		t.Fatalf("choose = %d %v", res.Code, res.Body)
	}
	if res := choose(d.ID, `{"option":"o1"}`); res.Code != 409 {
		t.Fatalf("repeat = %d %v", res.Code, res.Body)
	}
	if len(woke) != 1 || woke[0].ConversationID != "pm:mist-tide" || woke[0].Body["text"] != "我选「只查询」" {
		t.Fatalf("PM was not handed the answer: %+v", woke)
	}

	// A flow decision (the demo's D-7) acts on its own and does not post for the person.
	woke = nil
	if res := choose("D-7", `{"option":"spike"}`); res.Code != 200 {
		t.Fatal("choose D-7")
	}
	if len(woke) != 0 {
		t.Fatalf("flow decision woke PM: %+v", woke)
	}
}
