package api_test

import "testing"

// cadora: T-755 C1
// cadora: T-755 C2
// cadora: T-755 C3
// GET /conversations?project=, /conversations/{id}/messages and /inbox?project= return only that project's records.
func TestProjectIsolationHTTP(t *testing.T) {
	c := queueClient(t)
	if _, err := c.store.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
	for conv, text := range map[string]string{"pm:demo": "A 说的", "pm:other": "B 说的"} {
		if _, err := c.store.PostMessage(conv, "user", "text", map[string]any{"text": text}); err != nil {
			t.Fatal(err)
		}
	}
	status, _, list := c.do("GET", "/api/v1/conversations?project=demo", "")
	if status != 200 {
		t.Fatalf("GET conversations = %d", status)
	}
	for _, v := range list {
		cv := v.(map[string]any)
		if p, _ := cv["projectId"].(string); p != "" && p != "demo" {
			t.Fatalf("conversation of another project: %v", cv)
		}
	}
	status, _, list = c.do("GET", "/api/v1/conversations/pm:demo/messages", "")
	if status != 200 || len(list) != 1 || list[0].(map[string]any)["text"] != "A 说的" {
		t.Fatalf("GET pm:demo messages = %d %v", status, list)
	}
	status, _, list = c.do("GET", "/api/v1/inbox?project=demo", "")
	if status != 200 {
		t.Fatalf("GET inbox = %d", status)
	}
	for _, v := range list {
		if p, _ := v.(map[string]any)["projectId"].(string); p != "" && p != "demo" {
			t.Fatalf("inbox item of another project: %v", v)
		}
	}
}
