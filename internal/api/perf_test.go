package api_test

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

// get returns the status, raw body and headers of a GET.
func (c *client) get(path string) (int, []byte, http.Header) {
	c.t.Helper()
	res, err := c.http.Get(c.base + path)
	if err != nil {
		c.t.Fatal(err)
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	return res.StatusCode, raw, res.Header
}

func TestBotListsCachedUntilAWrite(t *testing.T) {
	c := setup(t)
	c.login()
	for _, path := range []string{"/api/v1/projects/" + demoProjectID + "/bots", "/api/v1/bots"} {
		code, first, h := c.get(path)
		if code != 200 || !strings.Contains(h.Get("Server-Timing"), "cache;desc=miss") {
			t.Fatalf("%s first = %d %q", path, code, h.Get("Server-Timing"))
		}
		code, again, h := c.get(path)
		if code != 200 || !strings.Contains(h.Get("Server-Timing"), "cache;desc=hit") {
			t.Fatalf("%s repeat = %d %q", path, code, h.Get("Server-Timing"))
		}
		if string(first) != string(again) {
			t.Fatalf("%s: cached answer differs", path)
		}
	}
	// A write ends the cached answer: the next read sees it.
	var bots []map[string]any
	_, raw, _ := c.get("/api/v1/projects/" + demoProjectID + "/bots")
	json.Unmarshal(raw, &bots)
	id := bots[len(bots)-1]["id"].(string)
	if code, body, _ := c.do("PATCH", "/api/v1/bots/"+id, `{"name":"Renamed"}`); code != 200 {
		t.Fatalf("rename = %d %v", code, body)
	}
	code, raw, h := c.get("/api/v1/projects/" + demoProjectID + "/bots")
	if code != 200 || !strings.Contains(h.Get("Server-Timing"), "cache;desc=miss") || !strings.Contains(string(raw), `"Renamed"`) {
		t.Fatalf("after write = %d %q %s", code, h.Get("Server-Timing"), raw)
	}
	if code, _, _ := c.get("/api/v1/projects/nope/bots"); code != 404 {
		t.Fatalf("unknown project = %d", code)
	}
}

func TestOverviewCachedUntilAWrite(t *testing.T) {
	c := setup(t)
	c.login()
	if code, body, _ := c.do("GET", "/api/v1/projects/"+demoProjectID+"/overview", ""); code != 200 || body["cached"] != false {
		t.Fatalf("first overview = %d %v", code, body)
	}
	if code, body, _ := c.do("GET", "/api/v1/projects/"+demoProjectID+"/overview", ""); code != 200 || body["cached"] != true {
		t.Fatalf("repeat overview = %d %v", code, body)
	}
	if code, _, _ := c.do("POST", "/api/v1/conversations/pm:"+demoProjectID+"/messages", `{"text":"hi"}`); code != 200 {
		t.Fatalf("post = %d", code)
	}
	if code, body, _ := c.do("GET", "/api/v1/projects/"+demoProjectID+"/overview", ""); code != 200 || body["cached"] != false {
		t.Fatalf("after a write overview = %d %v", code, body)
	}
}

func TestMessagesArePaged(t *testing.T) {
	c := setup(t)
	c.login()
	for i := 0; i < 3; i++ {
		if code, _, _ := c.do("POST", "/api/v1/conversations/pm:"+demoProjectID+"/messages", `{"text":"m`+string(rune('a'+i))+`"}`); code != 200 {
			t.Fatalf("post %d = %d", i, code)
		}
	}
	_, raw, h := c.get("/api/v1/conversations/pm:" + demoProjectID + "/messages")
	var all []map[string]any
	json.Unmarshal(raw, &all)
	if len(all) < 3 || h.Get("X-Has-More") != "false" {
		t.Fatalf("default page = %d messages, more=%q", len(all), h.Get("X-Has-More"))
	}
	// Newest two, oldest first, then the ones before them.
	_, raw, h = c.get("/api/v1/conversations/pm:" + demoProjectID + "/messages?limit=2")
	var page []map[string]any
	json.Unmarshal(raw, &page)
	if len(page) != 2 || page[0]["id"] != all[len(all)-2]["id"] || page[1]["id"] != all[len(all)-1]["id"] {
		t.Fatalf("limit=2 = %v", page)
	}
	if h.Get("X-Has-More") != "true" || h.Get("X-Next-Before") != page[0]["id"] {
		t.Fatalf("limit=2 headers = %q %q", h.Get("X-Has-More"), h.Get("X-Next-Before"))
	}
	_, raw, _ = c.get("/api/v1/conversations/pm:" + demoProjectID + "/messages?limit=2&before=" + h.Get("X-Next-Before"))
	var older []map[string]any
	json.Unmarshal(raw, &older)
	if len(older) == 0 || older[len(older)-1]["id"] != all[len(all)-3]["id"] {
		t.Fatalf("older page = %v", older)
	}
	if code, _, _ := c.get("/api/v1/conversations/pm:" + demoProjectID + "/messages?limit=x"); code != 400 {
		t.Fatalf("bad limit = %d", code)
	}
	if code, _, _ := c.get("/api/v1/conversations/pm:" + demoProjectID + "/messages?before=M-nope"); code != 400 {
		t.Fatalf("unknown before = %d", code)
	}
}

func TestConversationsLimit(t *testing.T) {
	c := setup(t)
	c.login()
	_, _, all := c.do("GET", "/api/v1/conversations", "")
	if len(all) < 3 {
		t.Fatalf("conversations = %v", all)
	}
	_, _, two := c.do("GET", "/api/v1/conversations?limit=2", "")
	if len(two) != 2 {
		t.Fatalf("limit=2 = %d", len(two))
	}
	for i := range two {
		if two[i].(map[string]any)["id"] != all[i].(map[string]any)["id"] {
			t.Fatalf("limited list is not the head of the full one: %v / %v", two, all)
		}
	}
}

func TestRequestMetrics(t *testing.T) {
	c := setup(t)
	c.login()
	for i := range 2 {
		if code, body, _ := c.get("/api/v1/projects/" + demoProjectID + "/bots"); code != 200 {
			t.Fatalf("bot list request %d = %d %s", i+1, code, body)
		}
	}
	_, body, _ := c.do("GET", "/api/v1/debug/requests", "")
	routes, _ := body["routes"].(map[string]any)
	bots, _ := routes["GET /api/v1/projects/{p}/bots"].(map[string]any)
	if bots["count"] != 2.0 || bots["cacheHits"] != 1.0 || bots["cacheMisses"] != 1.0 {
		t.Fatalf("bots route = %v (routes %v)", bots, routes)
	}
	if body["slowAfterMs"] != 3000.0 || body["stallAfterMs"] != 15000.0 {
		t.Fatalf("thresholds = %v %v", body["slowAfterMs"], body["stallAfterMs"])
	}
}
