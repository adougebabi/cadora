package api_test

import "testing"

func TestMentionCandidates(t *testing.T) {
	c := setup(t)
	c.login()

	code, _, list := c.do("GET", "/api/v1/projects/cadora/mention-candidates", "")
	if code != 200 || len(list) == 0 {
		t.Fatalf("cadora candidates = %d %v", code, list)
	}
	first := list[0].(map[string]any)
	if first["botId"] != "cad-pm" || first["isPM"] != true || first["role"] != "pm" {
		t.Fatalf("first candidate = %v", first)
	}
	bots, err := c.store.BotsOnRecord("")
	if err != nil {
		t.Fatal(err)
	}
	projectOf := map[string]string{}
	for _, b := range bots {
		projectOf[b.ID] = b.ProjectID
	}
	for _, item := range list {
		m := item.(map[string]any)
		id, _ := m["botId"].(string)
		if projectOf[id] != "cadora" {
			t.Fatalf("candidate %s is from project %q", id, projectOf[id])
		}
		for _, key := range []string{"name", "role", "isPM", "avatar", "busy", "activity"} {
			if _, ok := m[key]; !ok {
				t.Fatalf("candidate %s has no %s: %v", id, key, m)
			}
		}
	}

	if code, _, _ := c.do("GET", "/api/v1/projects/nope/mention-candidates", ""); code != 404 {
		t.Fatalf("missing project = %d", code)
	}
}
