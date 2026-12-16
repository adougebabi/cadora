package store

import "testing"

// The old「设置 → 模型」becomes an API engine instance and every PM bot uses it, including one that had been
// switched to a CLI engine (which never did anything for PM); the helper model becomes an instance too.
// Running it again changes nothing.
func TestMigrateChatModels(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	for _, id := range []string{"a", "b"} {
		if _, err := st.CreateProject(id, id, "https://example.com/"+id+".git", "main"); err != nil {
			t.Fatal(err)
		}
	}
	// What the old app could leave behind: a PM label "DeepSeek" with no engine, and a PM on a CLI engine.
	if _, err := st.db.Exec(`UPDATE bots SET engine='DeepSeek', engine_key='' WHERE id='a-pm'`); err != nil {
		t.Fatal(err)
	}
	if _, err := st.db.Exec(`UPDATE bots SET engine='Claude Code', engine_key='claude', fallback_engine='codex' WHERE id='b-pm'`); err != nil {
		t.Fatal(err)
	}
	if _, err := st.SaveProviderConfig(ProviderConfig{URL: "https://api.deepseek.com/v1/", Key: "sk-1", Model: "deepseek-chat", PriceIn: 0.27, PriceOut: 1.1, Vision: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := st.SaveAssistConfig(AssistConfig{Model: "deepseek-lite"}); err != nil { // borrows PM's address and key
		t.Fatal(err)
	}
	for i := 0; i < 2; i++ {
		if err := st.MigrateChatModels(); err != nil {
			t.Fatal(err)
		}
	}
	list, err := st.APIInstances(false)
	if err != nil {
		t.Fatal(err)
	}
	if len(list) != 2 {
		t.Fatalf("instances = %+v", list)
	}
	pm, as := list[0], list[1]
	if pm.Name != "DeepSeek" || pm.Protocol != "openai" || pm.BaseURL != "https://api.deepseek.com/v1" || pm.Model != "deepseek-chat" ||
		!pm.Vision || pm.PriceIn != 0.27 || pm.PriceOut != 1.1 || !pm.Ready || !pm.Enabled {
		t.Fatalf("PM instance = %+v", pm)
	}
	if as.Name != "DeepSeek 辅助" || as.Model != "deepseek-lite" || as.BaseURL != pm.BaseURL || !as.HasKey {
		t.Fatalf("helper instance = %+v", as)
	}
	for _, p := range []string{"a", "b"} {
		primary, fallback, err := st.PMEngines(p)
		if err != nil || primary != pm.Key || fallback != "" {
			t.Fatalf("%s PM = %q / %q %v", p, primary, fallback, err)
		}
	}
	if b, _ := st.Bot("a-pm"); b.Engine == "DeepSeek" {
		t.Fatalf("PM label not updated: %+v", b)
	}
	if cfg, _ := st.AssistConfig(); cfg.Engine != as.Key {
		t.Fatalf("helper engine = %q", cfg.Engine)
	}
	// Later projects' PMs start on the same instance.
	if _, err := st.CreateProject("c", "c", "https://example.com/c.git", "main"); err != nil {
		t.Fatal(err)
	}
	if primary, _, _ := st.PMEngines("c"); primary != pm.Key {
		t.Fatalf("new PM = %q", primary)
	}
}

// An existing instance with the same address, key and model is reused instead of duplicated.
func TestMigrateChatModelsReusesInstance(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	name, proto, base, key, model := "已有", "openai", "https://api.example.com/v1", "sk-9", "m"
	v, err := st.CreateAPIInstance(APIInstanceInput{Name: &name, Protocol: &proto, BaseURL: &base, Key: key, Model: &model})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.SaveProviderConfig(ProviderConfig{URL: base, Key: key, Model: model}); err != nil {
		t.Fatal(err)
	}
	if err := st.MigrateChatModels(); err != nil {
		t.Fatal(err)
	}
	if list, _ := st.APIInstances(false); len(list) != 1 || list[0].Key != v.Key {
		t.Fatalf("instances = %+v", list)
	}
}

// Without old settings nothing is created and a PM on a CLI engine is cleared.
func TestMigrateChatModelsNothingSaved(t *testing.T) {
	st, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if _, err := st.CreateProject("a", "a", "https://example.com/a.git", "main"); err != nil {
		t.Fatal(err)
	}
	st.db.Exec(`UPDATE bots SET engine='Claude Code', engine_key='claude' WHERE id='a-pm'`)
	if err := st.MigrateChatModels(); err != nil {
		t.Fatal(err)
	}
	if list, _ := st.APIInstances(false); len(list) != 0 {
		t.Fatalf("instances = %+v", list)
	}
	if primary, _, _ := st.PMEngines("a"); primary != "" {
		t.Fatalf("PM = %q", primary)
	}
}
