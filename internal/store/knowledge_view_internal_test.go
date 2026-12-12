package store

import "testing"

// TestKnowledgeViewLibraryFields (T-120): each rule carries its folder, category, tags and, while the file is still the
// content a done knowledge task wrote, that task, its commit and finish time; unreadable files stay listed, empty.
func TestKnowledgeViewLibraryFields(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()
	if _, err := s.CreateProject("demo", "Demo", "file:///repo.git", "main"); err != nil {
		t.Fatal(err)
	}
	written := "# 文案要短\n\n按钮文案不超过四个字。\n"
	p, err := s.ProposeKnowledge("demo", "rules/short-copy", written, "他说的", "pm")
	if err != nil {
		t.Fatal(err)
	}
	if p, err = s.ReviewProposal(p.ID, true); err != nil {
		t.Fatal(err)
	}
	mustExec := func(q string, args ...any) {
		t.Helper()
		if _, err := s.db.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	mustExec("UPDATE tasks SET state='done', updated=1700000000000 WHERE id=?", p.TaskID)
	mustExec("INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,ended,result) VALUES('R-k1',?,'knowledge','','','git','succeeded',1,2,?)", p.TaskID, `{"headSha":"aaaaaaa111"}`)
	mustExec("INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,ended,result) VALUES('R-k2',?,'integrate','','','git','succeeded',3,4,?)", p.TaskID, `{"mergeSha":"bbbbbbb222"}`)
	files := map[string]string{
		".cadora/rules/short-copy.md":  written,
		".cadora/rules/edited.md":      "---\ntasks: [T-7]\ntags: [文案]\ncategory: ops\n---\n# 手改的\n\n正文",
		".cadora/design/ui/buttons.md": "# 按钮\n\n圆角 8px",
		".cadora/rules/broken.md":      "---\nnot_a_field: 1\n---\n# 坏的",
	}
	mustExec("INSERT INTO knowledge_snapshots(project_id,sha,files,at,stale) VALUES('demo','c0ffee',?,5,0)", encodeJSON(files))

	v, err := s.KnowledgeView("demo")
	if err != nil {
		t.Fatal(err)
	}
	byPath := map[string]KnowledgeDoc{}
	for _, d := range v.Docs {
		byPath[d.Path] = d
	}
	short := byPath[".cadora/rules/short-copy.md"]
	if short.TaskID != p.TaskID || short.Commit != "bbbbbbb222" || short.Updated != 1700000000000 || short.Author != "PM" || short.Section != "rules" || short.Category != "workflow" {
		t.Fatalf("short-copy: %+v", short)
	}
	edited := byPath[".cadora/rules/edited.md"]
	if edited.TaskID != "T-7" || edited.Commit != "" || edited.Updated != 0 || edited.Category != "ops" || len(edited.Tags) != 1 {
		t.Fatalf("edited: %+v", edited)
	}
	if b := byPath[".cadora/design/ui/buttons.md"]; b.Section != "design/ui" || b.Category != "design" {
		t.Fatalf("buttons: %+v", b)
	}
	broken, ok := byPath[".cadora/rules/broken.md"]
	if !ok || broken.Status != "unreadable" || broken.Body != "" {
		t.Fatalf("broken: %+v (listed %v)", broken, ok)
	}
	var issue bool
	for _, i := range v.Issues {
		issue = issue || i.Path == broken.Path
	}
	if !issue {
		t.Fatal("the unreadable file has no issue explaining it")
	}

	// Once the file changes outside the task, its commit and time are no longer claimed.
	files[".cadora/rules/short-copy.md"] = written + "\n补一句。\n"
	mustExec("UPDATE knowledge_snapshots SET files=? WHERE project_id='demo'", encodeJSON(files))
	v, _ = s.KnowledgeView("demo")
	for _, d := range v.Docs {
		if d.Path == ".cadora/rules/short-copy.md" && (d.Commit != "" || d.Updated != 0 || d.TaskID != p.TaskID) {
			t.Fatalf("changed short-copy: %+v", d)
		}
	}
}
