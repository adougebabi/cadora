package main

import (
	"cadora/internal/store"
	"path/filepath"
	"testing"
)

func TestRepair(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "ledger.db")
	s, err := store.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	db, err := open(path, "rw")
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	exec := func(query string) {
		t.Helper()
		if _, err := db.Exec(query); err != nil {
			t.Fatal(err)
		}
	}
	exec(`INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,spec,result) VALUES
 ('a','t','dev','b','s','Codex','succeeded',100,'{"engine":{"model":"gpt-5"}}','{}'),
 ('b','t','dev','b','s','Codex','succeeded',101,'{}','{"model":"gpt-5-mini"}'),
 ('c','other','dev','b','s','Codex','succeeded',102,'{}','{}'),
 ('d','other','dev','b','s','Codex','succeeded',103,'{}','{}');
 INSERT INTO usage_ledger(project_id,bot_id,run_id,kind,engine,model,tokens_in,tokens_cached,day,at)
 SELECT 'p','b',id,'run',engine,CASE WHEN id='d' THEN 'existing' ELSE '' END,1000000,500000,'1970-01-01',200 FROM runs;
 CREATE TRIGGER fail BEFORE UPDATE ON usage_ledger WHEN new.run_id='b' BEGIN SELECT raise(abort,'rollback'); END;`)
	check := func(path string, n int) {
		t.Helper()
		d, err := open(path, "ro")
		if err != nil {
			t.Fatal(err)
		}
		defer d.Close()
		var got int
		if err = d.QueryRow("SELECT count(*) FROM usage_ledger WHERE model='' AND cost=0").Scan(&got); err != nil || got != n {
			t.Fatal(got, err)
		}
	}
	r, err := run(path, "", nil)
	if err != nil || r.Planned != 2 || r.Updated != 0 || r.Skipped != 1 || r.Items[2].RunID != "c" || r.Items[2].Time == "" || r.Items[2].Reason == "" {
		t.Fatal(r, err)
	}
	check(path, 3)
	if _, err = run(path, dir, nil); err == nil {
		t.Fatal("expected rollback")
	}
	check(path, 3)
	exec("DROP TRIGGER fail")
	if _, err = run(path, path, nil); err == nil {
		t.Fatal("invalid backup destination")
	}
	check(path, 3)
	r, err = run(path, dir, nil)
	if err != nil || r.Updated != 2 || r.Skipped != 1 {
		t.Fatal(r, err)
	}
	check(r.Backup, 3)
	check(path, 1)
	r, err = run(path, dir, nil)
	if err != nil || r.Updated != 0 || r.Skipped != 1 {
		t.Fatal(r, err)
	}
	u, err := s.TaskUsage("t")
	if err != nil || u.Unpriced != 0 || u.Cost != 0.825 {
		t.Fatal(u, err)
	}
}

func TestHistory(t *testing.T) {
	x := record{item: item{RunID: "r"}, project: "p", bot: "b", space: "s", started: 100, spec: "{}", result: "{}", in: 100}
	f := fact{"p", "b", "s", "gpt-5", "CLI snapshot", 90, 101, []string{"r"}}
	other := f
	other.Model = "gpt-5-mini"
	if x.resolve([]fact{f, other}) != "历史模型证据冲突" || x.Model != "" {
		t.Fatal(x)
	}
	other.UntilMS = 100
	x.resolve([]fact{f, other})
	if x.Model != "gpt-5" {
		t.Fatal(x)
	}
}
