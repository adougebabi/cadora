package api_test

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"cadora/internal/api"
	"cadora/internal/brand"
	"cadora/internal/model"
	"cadora/internal/store"
)

func TestBotEngineBindingList(t *testing.T) {
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	store.PasswordRounds = 1000
	if err := st.SetPassword("me", "binding test password"); err != nil {
		t.Fatal(err)
	}
	sess, err := st.Login("me", "binding test password")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	join := func(name string, engines ...string) string {
		t.Helper()
		invite, err := st.CreateInvite()
		if err != nil {
			t.Fatal(err)
		}
		id, _, err := st.JoinSpace(invite, name, 1, nil, store.Detected{Engines: engines})
		if err != nil {
			t.Fatal(err)
		}
		if err := st.AssignSpace("demo", id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	space := join("Build space", "claude")
	other := join("Other space", "claude")
	handler := (&api.Server{Store: st}).Handler(nil)
	request := func(method, path, body string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.AddCookie(&http.Cookie{Name: brand.SessionCookie, Value: sess.Secret})
		r.Header.Set("X-CSRF-Token", sess.CSRF)
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, r)
		return w
	}
	do := func(method, path, body string, out any) {
		t.Helper()
		w := request(method, path, body)
		if w.Code != http.StatusOK {
			t.Fatalf("%s %s = %d %s", method, path, w.Code, w.Body.String())
		}
		if err := json.Unmarshal(w.Body.Bytes(), out); err != nil {
			t.Fatal(err)
		}
	}
	if w := request("POST", "/api/v1/projects/demo/bots", `{"name":"Unbound","role":"dev","engine":"claude"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("create without a space = %d %s", w.Code, w.Body.String())
	}
	var bot model.Bot
	do("POST", "/api/v1/projects/demo/bots", fmt.Sprintf(`{"name":"Bound","role":"dev","engine":"claude","engineSpaceId":%q}`, space), &bot)

	if w := request("PATCH", "/api/v1/bots/"+bot.ID, `{"engineKey":"codex"}`); w.Code != http.StatusBadRequest {
		t.Fatalf("rebind without a space = %d %s", w.Code, w.Body.String())
	}

	want := model.BotEngineBinding{SpaceID: space, SpaceName: "Build space", EngineKey: "claude", EngineName: "Claude Code", Available: true}
	check := func(got model.Bot) {
		t.Helper()
		if got.EngineBinding == nil || *got.EngineBinding != want {
			t.Fatalf("binding = %+v, want %+v", got.EngineBinding, want)
		}
	}
	for _, available := range []bool{true, false} {
		want.Available = available
		if !available {
			if _, err := st.Hello(space, "", store.Detected{Engines: []string{"codex"}}, nil); err != nil {
				t.Fatal(err)
			}
		}
		for _, path := range []string{"/api/v1/bots", "/api/v1/projects/demo/bots"} {
			var bots []model.Bot
			do("GET", path, "", &bots)
			found := false
			for _, b := range bots {
				if b.ID == bot.ID {
					check(b)
					found = true
				}
			}
			if !found {
				t.Fatalf("%s omitted %s", path, bot.ID)
			}
		}
		var detail store.BotDetail
		do("GET", "/api/v1/bots/"+bot.ID, "", &detail)
		check(*detail.Bot)
		if detail.ActiveTaskIDs == nil || len(detail.ActiveTaskIDs) != 0 {
			t.Fatalf("new bot's activeTaskIds must be an empty array: %#v", detail.ActiveTaskIDs)
		}
	}
	do("PATCH", "/api/v1/bots/"+bot.ID, fmt.Sprintf(`{"engineKey":"claude","engineSpaceId":%q}`, other), &bot)
	want.SpaceID, want.SpaceName, want.Available = other, "Other space", true
	check(bot)
}
