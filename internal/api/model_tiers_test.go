package api_test

import "testing"

// 设置 → 模型档位: saved global tiers come back on the next read (a page reload).
func TestGlobalModelTiersRoundTrip(t *testing.T) {
	c := setup(t)
	c.login()
	if code, body, _ := c.do("GET", "/api/v1/model-tiers", ""); code != 200 || len(body) != 0 {
		t.Fatalf("nothing saved yet: %d %v", code, body)
	}
	code, body, _ := c.do("PUT", "/api/v1/model-tiers", `{"codex":{"small":{"model":"gpt-6-luna","effort":"low"},"large":{"model":"gpt-6.3-astra","effort":"high"}}}`)
	if code != 200 {
		t.Fatalf("save: %d %v", code, body)
	}
	_, body, _ = c.do("GET", "/api/v1/model-tiers", "")
	large, _ := body["codex"].(map[string]any)["large"].(map[string]any)
	if large["model"] != "gpt-6.3-astra" || large["effort"] != "high" {
		t.Fatalf("read back: %v", body)
	}
	if code, _, _ := c.do("PUT", "/api/v1/model-tiers", `{"codex":{"small":{"effort":"max"}}}`); code != 400 {
		t.Fatalf("codex has no max effort: %d", code)
	}
}
