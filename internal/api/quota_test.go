package api_test

import "testing"

func TestQuotaUsageAPI(t *testing.T) {
	c := setup(t)
	c.login()
	code, body, _ := c.do("GET", "/api/v1/bots/"+demoDeveloperID+"/quota?window=24h", "")
	if code != 200 {
		t.Fatalf("bot quota = %d %v", code, body)
	}
	w, _ := body["window"].(map[string]any)
	if w["key"] != "24h" || w["label"] != "近 24 小时" || body["usage"] == nil || body["accounts"] == nil || body["limits"] == nil {
		t.Fatalf("bot quota = %v", body)
	}
	code, body, _ = c.do("GET", "/api/v1/projects/"+demoProjectID+"/quota", "")
	if w, _ := body["window"].(map[string]any); code != 200 || w["key"] != "5h" || body["accounts"] == nil {
		t.Fatalf("project quota = %d %v", code, body)
	}
	if code, _, _ := c.do("GET", "/api/v1/bots/nobody/quota", ""); code != 404 {
		t.Fatalf("missing bot = %d", code)
	}
}
