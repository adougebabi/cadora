package store

import (
	"fmt"
	"path/filepath"
	"strings"
	"testing"
)

func otherProject(t *testing.T, s *Store) {
	t.Helper()
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "main"); err != nil {
		t.Fatal(err)
	}
}

// T-800 C1, C3: every way of creating a task writes the requesting project (not the first one), and
// reassigning, merging and canceling leave it alone.
func TestTasksKeepTheRequestingProject(t *testing.T) {
	s, sp := schedSetup(t)
	otherProject(t, s)
	s.AssignSpace("other", sp)
	if _, err := s.AddBot("other", "plan", "方案", "claude"); err != nil {
		t.Fatal(err)
	}
	second, err := s.AddBot("other", "dev", "开发二号", "claude")
	if err != nil {
		t.Fatal(err)
	}
	dev := s.firstDevBot("other")
	want := map[string]bool{}
	add := func(id string, err error) {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		want[id] = true
	}
	one, err := s.CreateTask("other", NewTask{Title: "单个任务", Bot: dev})
	add(one.ID, err)
	batch, err := s.CreatePMTasks("other", "一批任务", []NewTask{{Title: "甲", Bot: dev}, {Title: "乙", Bot: dev}})
	add(batch[0].ID, err)
	want[batch[1].ID], want[batch[0].ParentID] = true, true
	plan, err := s.CreatePlanTask("other", NewPlan{Title: "方案", Brief: "怎么做"})
	add(plan.ID, err)
	inv, err := s.StartInvestigation("other", NewInvestigation{Question: "为什么慢"})
	add(inv.ID, err)
	p, err := s.ProposeKnowledge("other", "decisions/x.md", "# 决定\n\n内容\n", "理由", "pm")
	if err != nil {
		t.Fatal(err)
	}
	p, err = s.ReviewProposal(p.ID, true)
	add(p.TaskID, err)
	draft, err := s.PostMessage("pm:other", "pm", "text", map[string]any{"text": "草案", "draftState": "open"})
	if err != nil {
		t.Fatal(err)
	}
	entries, _, err := s.CreatePMDraftTasks("other", "", draft.ID, "pm:other", "", []NewTask{{Title: "草案任务", Bot: dev}}, make([]PMDraftEntry, 1))
	add(entries[0].Created.ID, err)

	check := func() {
		t.Helper()
		if list, err := s.Tasks("demo"); err != nil || len(list) != 0 {
			t.Fatalf("demo tasks = %+v %v", list, err)
		}
		list, err := s.Tasks("other")
		if err != nil || len(list) != len(want) {
			t.Fatalf("other has %d tasks, want %d (%v)", len(list), len(want), err)
		}
		for _, x := range list {
			if !want[x.ID] || x.ProjectID != "other" {
				t.Fatalf("unexpected %+v", x)
			}
		}
	}
	check()

	if _, err := s.ReassignTask(one.ID, second.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.ReassignTask(one.ID, "demo-dev-1"); err == nil {
		t.Fatal("a task must not go to another project's bot")
	}
	if _, err := s.TaskAction(batch[0].ID, "cancel"); err != nil {
		t.Fatal(err)
	}
	s.testExec(t, "UPDATE runs SET state='canceled' WHERE state='queued'")
	s.testExec(t, "UPDATE tasks SET state='integrating' WHERE id=?", batch[1].ID)
	s.testExec(t, "INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created) VALUES('R-merge',?,'integrate','',?,'git','running',1,1)", batch[1].ID, sp)
	if err := s.FinishRun(sp, "R-merge", RunResult{Outcome: "succeeded", Merged: true, MergeSHA: "abc1234"}); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Task(batch[1].ID); got.State != "done" {
		t.Fatalf("merged task is %s", got.State)
	}
	check()
}

// T-800 C4: v79 keeps what is right, moves a task whose evidence names one other project, and marks the rest
// 「未知」: listed, counted and dispatched for no project. A second run changes nothing.
func TestTaskProjectBackfill(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cadora.db")
	open := func() *Store {
		t.Helper()
		s, err := Open(path)
		if err != nil {
			t.Fatal(err)
		}
		return s
	}
	s := open()
	if _, err := s.CreateProject("demo", "Demo", "file:///tmp/none.git", "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateProject("other", "Other", "file:///tmp/other.git", "dev"); err != nil {
		t.Fatal(err)
	}
	version := 0
	for i, m := range migrations {
		if m == schemaV79 {
			version = i
		}
	}
	// Everything is recorded under other; conv is where it was asked for, repo where its runs worked.
	add := func(id, kind, state, conv, repo, extra string) {
		t.Helper()
		s.testExec(t, `INSERT INTO tasks(id,project_id,kind,title,state,bot_id,bot_pinned,origin_conv,updated,target_branch) VALUES(?,'other',?,?,?,'other-dev-1',1,?,1,'dev')`, id, kind, "任务 "+id, state, conv)
		if repo != "" {
			s.testExec(t, `INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,spec) VALUES(?,?,'dev','other-dev-1','','claude','succeeded',1,?)`, "R-"+id, id, fmt.Sprintf(`{"repo":{"url":%q}}`, repo))
		}
		if extra != "" {
			s.testExec(t, "UPDATE tasks SET "+extra+" WHERE id=?", id)
		}
	}
	add("T-901", "dev", "ready", "", "", "")                                              // no evidence: stays
	add("T-902", "dev", "done", "pm:other", "file:///tmp/other.git", "")                  // right: stays
	add("T-903", "dev", "ready", "", "file:///tmp/moved-away.git", "")                    // no project uses that repository: no evidence
	add("T-904", "parent", "triage", "pm:demo", "", "title='改进', bot_id=''")              // moves
	add("T-905", "dev", "ready", "group:demo", "", `parent_id='T-904', deps='["T-906"]'`) // moves
	add("T-906", "design", "ready", "", "", "bot_id=''")                                  // moves with the dev task waiting for it
	add("T-907", "dev", "done", "", "file:///tmp/none.git", "")                           // moves by repository
	add("T-908", "dev", "ready", "pm:demo", "file:///tmp/other.git", "")                  // contradicts itself: unknown
	add("T-909", "dev", "awaiting_merge", "pm:gone", "", "")                              // asked for in a project that is gone: unknown
	s.testExec(t, `INSERT INTO tasks(id,project_id,kind,title,state,updated) VALUES('T-910','demo','parent','改进','triage',1)`)
	for _, id := range []string{"T-905", "T-908"} {
		s.testExec(t, `INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started) VALUES(?,?,'dev','other-dev-1','','claude','queued',0)`, "RQ-"+id, id)
	}
	s.testExec(t, `INSERT INTO decisions(id,project_id,task_id,question,options,state,created) VALUES('D-905','other','T-905','?','[]','open',1)`)
	s.testExec(t, `INSERT INTO messages(id,conversation_id,author,kind,at,body) VALUES('m-905','task:T-905','user','text',1,'{"text":"x"}')`)

	dump := func() string {
		t.Helper()
		var b strings.Builder
		for _, q := range []string{
			"SELECT id||'|'||project_id||'|'||title||'|'||state||'|'||bot_id||'|'||bot_pinned||'|'||parent_id||'|'||target_branch||'|'||updated FROM tasks ORDER BY id",
			"SELECT id||'|'||bot_id||'|'||state FROM runs ORDER BY id",
			"SELECT id||'|'||project_id FROM projects ORDER BY id",
			"SELECT id||'|'||project_id FROM decisions ORDER BY id",
			"SELECT id||'|'||project_id FROM messages ORDER BY id",
			"SELECT task_id||'|'||from_project||'|'||to_project||'|'||evidence FROM task_project_backfill ORDER BY task_id",
		} {
			q = strings.Replace(q, "id||'|'||project_id FROM projects", "id||'|'||name FROM projects", 1)
			rows, err := s.db.Query(q)
			if err != nil {
				t.Fatal(err)
			}
			for rows.Next() {
				var line string
				rows.Scan(&line)
				b.WriteString(line + "\n")
			}
			rows.Close()
		}
		return b.String()
	}
	migrate := func() string {
		t.Helper()
		s.testExec(t, fmt.Sprintf("PRAGMA user_version=%d", version))
		s.Close()
		s = open()
		return dump()
	}
	first := migrate()
	defer func() { s.Close() }()
	tx, err := s.db.Begin()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(schemaV79); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(); err != nil {
		t.Fatal(err)
	}
	second := dump()
	if first != second {
		t.Fatalf("the second run changed something:\n%s\n---\n%s", first, second)
	}

	for id, want := range map[string]string{"T-901": "other", "T-902": "other", "T-903": "other", "T-904": "demo", "T-905": "demo", "T-906": "demo",
		"T-907": "demo", "T-908": UnknownProject, "T-909": UnknownProject, "T-910": "demo"} {
		got, err := s.Task(id)
		if err != nil || got.ProjectID != want {
			t.Errorf("%s belongs to %q, want %q (%v)", id, got.ProjectID, want, err)
		}
	}
	moved, _ := s.Task("T-905")
	if moved.BotID != "demo-dev-1" || moved.BotPinned || moved.ParentID != "T-904" || moved.TargetBranch != "main" {
		t.Errorf("moved task = bot %q pinned %v parent %q target %q", moved.BotID, moved.BotPinned, moved.ParentID, moved.TargetBranch)
	}
	if p, _ := s.Task("T-904"); p.Title != "改进（T-904）" {
		t.Errorf("container title = %q", p.Title)
	}
	if done, _ := s.Task("T-907"); done.BotID != "other-dev-1" {
		t.Errorf("a finished task keeps its bot, got %q", done.BotID)
	}
	if !strings.Contains(first, "D-905|demo\n") || !strings.Contains(first, "m-905|demo\n") || !strings.Contains(first, "RQ-T-905|demo-dev-1|queued\n") {
		t.Errorf("records of the moved task did not follow:\n%s", first)
	}

	projects, err := s.Projects()
	if err != nil || len(projects) != 2 {
		t.Fatalf("projects = %+v %v", projects, err)
	}
	if _, err := s.Project(UnknownProject); err == nil {
		t.Error("「未知」 must not be readable as a project")
	}
	for project, want := range map[string]int{"demo": 5, "other": 3} {
		list, err := s.Tasks(project)
		if err != nil || len(list) != want {
			t.Errorf("%s has %d tasks, want %d (%v)", project, len(list), want, err)
		}
		queue, _ := s.Queue(project)
		for _, q := range queue {
			if q.ID == "T-908" || q.ID == "T-909" {
				t.Errorf("%s queue holds %s", project, q.ID)
			}
		}
	}
	// Its queued run is never handed out; the clock tick copes with it.
	code, _ := s.CreateInvite()
	sp, _, err := s.JoinSpace(code, "VPS", 4, nil, Detected{OS: "linux", CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("demo", sp)
	s.AssignSpace("other", sp)
	for range 4 {
		run, err := s.NextRun(sp)
		if err != nil {
			t.Fatal(err)
		}
		if run != nil && run.TaskID == "T-908" {
			t.Fatal("a task of unknown owner was dispatched")
		}
	}
	if err := s.Sweep(); err != nil {
		t.Fatal(err)
	}
	// A running one still holds its slot, as unknown.
	s.testExec(t, "UPDATE runs SET state='running', space_id=?, started=? WHERE id='RQ-T-908'", sp, s.now())
	spaces, err := s.Spaces()
	if err != nil || spaces[0].RunningUnknown != 1 {
		t.Fatalf("unknown runs = %+v %v", spaces, err)
	}
}
