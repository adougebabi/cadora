package api_test

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestOverviewMatchesOwnEndpoints(t *testing.T) {
	c := setup(t)
	c.login()
	code, body, _ := c.do("GET", "/api/v1/projects/"+demoProjectID+"/overview", "")
	if code != 200 {
		t.Fatalf("overview = %d %v", code, body)
	}
	if body["cached"] != false || body["project"] != demoProjectID {
		t.Fatalf("overview head = %v", body)
	}
	if _, ok := body["ms"].(float64); !ok {
		t.Fatalf("overview has no total ms: %v", body)
	}
	segs := body["segments"].(map[string]any)
	own := map[string]string{
		"spaces": "/api/v1/spaces",
		"tasks":  "/api/v1/projects/" + demoProjectID + "/tasks",
		"spend":  "/api/v1/projects/" + demoProjectID + "/spend",
		"inbox":  "/api/v1/inbox",
	}
	if len(segs) != len(own) {
		t.Fatalf("segments = %v", segs)
	}
	for name, path := range own {
		seg, _ := segs[name].(map[string]any)
		if seg == nil || seg["error"] != nil {
			t.Fatalf("%s segment = %v", name, seg)
		}
		if _, ok := seg["ms"].(float64); !ok {
			t.Fatalf("%s segment has no ms: %v", name, seg)
		}
		code, obj, list := c.do("GET", path, "")
		if code != 200 {
			t.Fatalf("%s = %d", path, code)
		}
		var want any = obj
		if obj == nil {
			want = list
		}
		// Compare as JSON so number types and empty lists line up.
		w, _ := json.Marshal(want)
		g, _ := json.Marshal(seg["data"])
		var wv, gv any
		json.Unmarshal(w, &wv)
		json.Unmarshal(g, &gv)
		if name == "inbox" { // some items stamp "at" with the read time
			stripAt(wv)
			stripAt(gv)
		}
		if !reflect.DeepEqual(wv, gv) {
			t.Fatalf("%s differs from %s:\n got %s\nwant %s", name, path, g, w)
		}
	}
	if code, body, _ := c.do("GET", "/api/v1/projects/"+demoProjectID+"/overview", ""); code != 200 || body["cached"] != true {
		t.Fatalf("second overview = %d cached=%v", code, body["cached"])
	}
}

func TestOverviewUnknownProjectMarksSegments(t *testing.T) {
	c := setup(t)
	c.login()
	code, body, _ := c.do("GET", "/api/v1/projects/nope/overview", "")
	if code != 200 {
		t.Fatalf("overview = %d %v", code, body)
	}
	segs := body["segments"].(map[string]any)
	for _, name := range []string{"tasks", "spend"} {
		e, _ := segs[name].(map[string]any)["error"].(map[string]any)
		if e["code"] != "NOT_FOUND" {
			t.Fatalf("%s = %v", name, segs[name])
		}
	}
	if segs["spaces"].(map[string]any)["error"] != nil {
		t.Fatalf("spaces = %v", segs["spaces"])
	}
}

func TestOverviewNeedsLogin(t *testing.T) {
	c := setup(t)
	if code, _, _ := c.do("GET", "/api/v1/projects/"+demoProjectID+"/overview", ""); code != 401 {
		t.Fatalf("unauthenticated = %d", code)
	}
}

func stripAt(v any) {
	for _, it := range v.([]any) {
		delete(it.(map[string]any), "at")
	}
}
