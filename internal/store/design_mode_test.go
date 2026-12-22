package store

import (
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"path/filepath"
	"strings"
	"testing"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// TestDesignStageMigrationV14ToV15 opens a real v14 SQLite database whose projects still store
// the legacy boolean settings.designStage, upgrades it via Open (running schema_v15.sql),
// and checks both the migrated values and task-creation behavior (C1, C5).
func TestDesignStageMigrationV14ToV15(t *testing.T) {
	dbPath := filepath.Join(t.TempDir(), "legacy.db")
	rawDB, err := sql.Open("sqlite", "file:"+dbPath+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 14; i++ {
		if _, err := rawDB.Exec(migrations[i]); err != nil {
			t.Fatalf("apply v%d: %v", i+1, err)
		}
	}
	if _, err := rawDB.Exec("PRAGMA user_version = 14"); err != nil {
		t.Fatal(err)
	}
	// Seed two legacy projects: one with designStage=true, one with designStage=false.
	onSettings := `{"designStage":true,"mergeMode":"pr","autoMerge":false,"reworkCap":3,"humanWipCap":4,"approvalTimeout":"wait","dailyBudget":20,"devSpaces":[],"verifySpaces":[]}`
	offSettings := `{"designStage":false,"mergeMode":"direct","autoMerge":true,"reworkCap":2,"humanWipCap":3,"approvalTimeout":"cancel","dailyBudget":10,"devSpaces":[],"verifySpaces":[]}`
	for _, p := range []struct{ id, name, settings string }{
		{"legacy-on", "Legacy On", onSettings},
		{"legacy-off", "Legacy Off", offSettings},
	} {
		if _, err := rawDB.Exec("INSERT INTO projects(id,name,repo,target_branch,settings,created) VALUES(?,?,'file:///repo.git','main',?,1000)", p.id, p.name, p.settings); err != nil {
			t.Fatal(err)
		}
		for i, b := range []struct{ id, role, name string }{
			{p.id + "-dev-1", "dev", "开发-1"},
			{p.id + "-design-1", "design", "设计-1"},
		} {
			if _, err := rawDB.Exec("INSERT INTO bots("+botCols+",position) VALUES(?,?,?,?,?,'','','idle','','',0,0,1,?,'claude','',?)",
				b.id, p.id, b.role, b.name, "Claude Code", `{"seed":1,"shape":"round"}`, i); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := rawDB.Close(); err != nil {
		t.Fatal(err)
	}

	s, err := Open(dbPath)
	if err != nil {
		t.Fatalf("Open migrated db: %v", err)
	}
	defer s.Close()

	var ver int
	if err := s.db.QueryRow("PRAGMA user_version").Scan(&ver); err != nil || ver != len(migrations) {
		t.Fatalf("user_version = %d (want %d), err=%v", ver, len(migrations), err)
	}

	// Verify raw JSON in DB replaced designStage with designMode.
	for _, tc := range []struct {
		id       string
		wantMode string
	}{
		{"legacy-on", model.DesignModePrototype},
		{"legacy-off", model.DesignModeOff},
	} {
		var raw string
		if err := s.db.QueryRow("SELECT settings FROM projects WHERE id=?", tc.id).Scan(&raw); err != nil {
			t.Fatal(err)
		}
		if strings.Contains(raw, "designStage") {
			t.Fatalf("%s settings still contains designStage: %s", tc.id, raw)
		}
		var obj map[string]any
		if err := json.Unmarshal([]byte(raw), &obj); err != nil {
			t.Fatal(err)
		}
		if obj["designMode"] != tc.wantMode {
			t.Fatalf("%s raw designMode = %v, want %s", tc.id, obj["designMode"], tc.wantMode)
		}
	}

	// Verify decoded ProjectSettings and preserved fields.
	pOn, err := s.Project("legacy-on")
	if err != nil || pOn.Settings.DesignMode != model.DesignModePrototype || pOn.Settings.MergeMode != "pr" || pOn.Settings.ReworkCap != 3 {
		t.Fatalf("legacy-on = %+v, err=%v", pOn, err)
	}
	pOff, err := s.Project("legacy-off")
	if err != nil || pOff.Settings.DesignMode != model.DesignModeOff || pOff.Settings.MergeMode != "direct" || !pOff.Settings.AutoMerge || pOff.Settings.ReworkCap != 2 {
		t.Fatalf("legacy-off = %+v, err=%v", pOff, err)
	}

	// Verify task-creation behavior matches pre-upgrade behavior:
	// legacy-on (prototype) generates a design task; legacy-off (off) does not.
	devOn, err := s.CreateTask("legacy-on", NewTask{
		Title:    "新增仪表盘",
		Brief:    "加一个页面",
		Bot:      "legacy-on-dev-1",
		Criteria: []model.Criterion{{Text: "当打开页面时，应看到数据"}},
		Design:   true,
		By:       "pm",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(devOn.Deps) != 1 {
		t.Fatalf("legacy-on dev task should depend on a design task, deps=%v", devOn.Deps)
	}
	designOn, err := s.Task(devOn.Deps[0])
	if err != nil || designOn.Kind != "design" {
		t.Fatalf("legacy-on design task = %+v, err=%v", designOn, err)
	}

	devOff, err := s.CreateTask("legacy-off", NewTask{
		Title:    "新增接口",
		Brief:    "加一个接口",
		Bot:      "legacy-off-dev-1",
		Criteria: []model.Criterion{{Text: "当请求接口时，应返回 200"}},
		Design:   true,
		By:       "pm",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(devOff.Deps) != 0 {
		t.Fatalf("legacy-off dev task must not have design task dep, deps=%v", devOff.Deps)
	}
	tasksOff, _ := s.Tasks("legacy-off")
	for _, tk := range tasksOff {
		if tk.Kind == "design" {
			t.Fatalf("legacy-off must not create design task, got %+v", tk)
		}
	}
}

// TestDesignModeThreeModesAndCompatibility verifies all three designMode values (code, prototype, off),
// persistence across SaveSettings/Project, validation, and legacy JSON/patch compatibility (C2, C3, C5).
func TestDesignModeThreeModesAndCompatibility(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	p, err := s.CreateProject("demo", "Demo", "file:///repo.git", "main")
	if err != nil {
		t.Fatal(err)
	}
	if p.Settings.DesignMode != model.DesignModePrototype {
		t.Fatalf("new project default designMode = %q, want prototype", p.Settings.DesignMode)
	}

	// 1. prototype mode: design=true creates a design task + design run, and dev task depends on it.
	devProto, err := s.CreateTask("demo", NewTask{
		Title:    "原型模式页面",
		Brief:    "先出原型",
		Bot:      "demo-dev-1",
		Criteria: []model.Criterion{{Text: "当打开页面时，应有布局"}},
		Design:   true,
		By:       "pm",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(devProto.Deps) != 1 {
		t.Fatalf("prototype mode: want 1 design dep, got %v", devProto.Deps)
	}
	if dt, err := s.Task(devProto.Deps[0]); err != nil || dt.Kind != "design" {
		t.Fatalf("prototype mode: design task = %+v, err=%v", dt, err)
	}
	if runs, _ := s.Runs(devProto.Deps[0]); len(runs) != 1 || runs[0].Kind != "design" {
		t.Fatalf("prototype mode: design runs = %+v", runs)
	}

	// 2. code mode: saves & persists; design=true currently creates a design task (same as prototype).
	p, err = s.SaveSettings("demo", json.RawMessage(`{"designMode":"code"}`))
	if err != nil || p.Settings.DesignMode != model.DesignModeCode {
		t.Fatalf("save code mode: %+v, err=%v", p, err)
	}
	if reread, _ := s.Project("demo"); reread.Settings.DesignMode != model.DesignModeCode {
		t.Fatalf("reread code mode = %q", reread.Settings.DesignMode)
	}
	devCode, err := s.CreateTask("demo", NewTask{
		Title:    "代码设计模式页面",
		Brief:    "在代码里做设计",
		Bot:      "demo-dev-1",
		Criteria: []model.Criterion{{Text: "当预览页面时，应显示新布局"}},
		Design:   true,
		By:       "pm",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(devCode.Deps) != 1 {
		t.Fatalf("code mode: want 1 design dep, got %v", devCode.Deps)
	}
	if dt, err := s.Task(devCode.Deps[0]); err != nil || dt.Kind != "design" {
		t.Fatalf("code mode: design task = %+v, err=%v", dt, err)
	}
	if runs, _ := s.Runs(devCode.Deps[0]); len(runs) != 1 || runs[0].Kind != "design" {
		t.Fatalf("code mode: design runs = %+v", runs)
	}

	// 3. off mode: saves & persists; design=true does NOT create a design task.
	p, err = s.SaveSettings("demo", json.RawMessage(`{"designMode":"off"}`))
	if err != nil || p.Settings.DesignMode != model.DesignModeOff {
		t.Fatalf("save off mode: %+v, err=%v", p, err)
	}
	if reread, _ := s.Project("demo"); reread.Settings.DesignMode != model.DesignModeOff {
		t.Fatalf("reread off mode = %q", reread.Settings.DesignMode)
	}
	beforeTasks, _ := s.Tasks("demo")
	devOff, err := s.CreateTask("demo", NewTask{
		Title:    "关闭设计模式页面",
		Brief:    "不要生成设计任务",
		Bot:      "demo-dev-1",
		Criteria: []model.Criterion{{Text: "当创建任务时，应直接进开发"}},
		Design:   true,
		By:       "pm",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(devOff.Deps) != 0 {
		t.Fatalf("off mode: dev task must not depend on any design task, deps=%v", devOff.Deps)
	}
	afterTasks, _ := s.Tasks("demo")
	if len(afterTasks) != len(beforeTasks)+1 {
		t.Fatalf("off mode: expected exactly 1 new task (dev only), before=%d after=%d", len(beforeTasks), len(afterTasks))
	}

	// Validation & backward compatibility for SaveSettings and JSON unmarshaling.
	for _, bad := range []string{`{"designMode":""}`, `{"designMode":"auto"}`, `{"designMode":true}`, `{"designStage":"yes"}`} {
		if _, err := s.SaveSettings("demo", json.RawMessage(bad)); err == nil {
			t.Fatalf("expected error for invalid patch %s", bad)
		}
	}
	if p, err := s.SaveSettings("demo", json.RawMessage(`{"designStage":true}`)); err != nil || p.Settings.DesignMode != model.DesignModePrototype {
		t.Fatalf("legacy designStage=true patch: %+v, err=%v", p, err)
	}
	if p, err := s.SaveSettings("demo", json.RawMessage(`{"designStage":false}`)); err != nil || p.Settings.DesignMode != model.DesignModeOff {
		t.Fatalf("legacy designStage=false patch: %+v, err=%v", p, err)
	}

	var decoded model.ProjectSettings
	if err := json.Unmarshal([]byte(`{"designStage":true,"mergeMode":"pr"}`), &decoded); err != nil || decoded.DesignMode != model.DesignModePrototype {
		t.Fatalf("unmarshal legacy true = %+v, err=%v", decoded, err)
	}
	decoded = model.ProjectSettings{}
	if err := json.Unmarshal([]byte(`{"designStage":false,"mergeMode":"pr"}`), &decoded); err != nil || decoded.DesignMode != model.DesignModeOff {
		t.Fatalf("unmarshal legacy false = %+v, err=%v", decoded, err)
	}
	decoded = model.ProjectSettings{}
	if err := json.Unmarshal([]byte(`{"designMode":"code","designStage":false}`), &decoded); err != nil || decoded.DesignMode != model.DesignModeCode {
		t.Fatalf("unmarshal both fields = %+v, err=%v", decoded, err)
	}
}

// TestDocsCheckPreviewService verifies DocsCheck reports recipePath and previewService from RepoFacts (C4).
func TestDocsCheckPreviewService(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	if _, err := s.CreateProject("demo", "Demo", "file:///repo.git", "main"); err != nil {
		t.Fatal(err)
	}
	// Before any space is assigned, recipePath is still reported and previewService is false.
	d, err := s.DocsCheck("demo")
	if err != nil || d.RecipePath != flow.RecipePath || d.PreviewService {
		t.Fatalf("no-space docs check = %+v, err=%v", d, err)
	}

	code, _ := s.CreateInvite()
	sp, _, err := s.JoinSpace(code, "mac", 2, nil, Detected{CPUs: 4, MemoryM: 8192})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}

	// Recipe exists without a preview service.
	if err := s.SaveCheck(sp, "demo", []CheckItem{{Key: "read", OK: true}}, []string{"main"}, &RepoFacts{
		ClaudeMD:     true,
		VerifyRecipe: true,
	}); err != nil {
		t.Fatal(err)
	}
	d, err = s.DocsCheck("demo")
	if err != nil || !d.VerifyRecipe || d.PreviewService || d.RecipePath != flow.RecipePath {
		t.Fatalf("without preview service = %+v, err=%v", d, err)
	}

	// Switching designMode does not mark access checks stale or clear preview status.
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"designMode":"code"}`)); err != nil {
		t.Fatal(err)
	}
	d, err = s.DocsCheck("demo")
	if err != nil || d.State != "ok" || d.PreviewService {
		t.Fatalf("after designMode switch = %+v, err=%v", d, err)
	}

	// Recipe updated with a preview service.
	if err := s.SaveCheck(sp, "demo", []CheckItem{{Key: "read", OK: true}}, []string{"main"}, &RepoFacts{
		ClaudeMD:       true,
		VerifyRecipe:   true,
		PreviewService: true,
	}); err != nil {
		t.Fatal(err)
	}
	d, err = s.DocsCheck("demo")
	if err != nil || !d.VerifyRecipe || !d.PreviewService || d.RecipePath != flow.RecipePath {
		t.Fatalf("with preview service = %+v, err=%v", d, err)
	}
}

// TestCodeDesignSpecAndNoRetryFinish verifies store-level code-mode RunSpec generation (branch, designMode,
// code-mode brief) and FinishRun handling for NoRetry failures vs succeeded code-mode design results.
func TestCodeDesignSpecAndNoRetryFinish(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	if _, err := s.CreateProject("demo", "Demo", "file:///repo.git", "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveSettings("demo", json.RawMessage(`{"designMode":"code"}`)); err != nil {
		t.Fatal(err)
	}
	code, _ := s.CreateInvite()
	sp, _, err := s.JoinSpace(code, "mac", 2, nil, Detected{CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}, Features: []string{FeatureDesignCode}})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.AssignSpace("demo", sp); err != nil {
		t.Fatal(err)
	}

	devTask, err := s.CreateTask("demo", NewTask{
		Title:    "新设置页",
		Brief:    "调整项目设置布局",
		Bot:      "demo-dev-1",
		Criteria: []model.Criterion{{Text: "当打开设置页时，应看到新布局"}},
		Design:   true,
	})
	if err != nil {
		t.Fatal(err)
	}
	designID := devTask.Deps[0]
	designTask, err := s.Task(designID)
	if err != nil {
		t.Fatal(err)
	}
	if designTask.Branch != "cadora/"+designID {
		t.Fatalf("code design task branch = %q, want cadora/%s", designTask.Branch, designID)
	}

	spec, err := s.NextRun(sp)
	if err != nil || spec == nil {
		t.Fatalf("NextRun = %+v, err=%v", spec, err)
	}
	if spec.Kind != "design" || spec.DesignMode != model.DesignModeCode || spec.Repo.Branch != designTask.Branch {
		t.Fatalf("spec = %+v", spec)
	}
	for _, want := range []string{"web/src/mock/", "不接后端、不改服务端代码", "{{prototype_dir}}/pages.txt",
		// The design is the app itself, not a demo page beside it (a design once built a mock-only /t-59 route).
		"直接修改现有的页面、路由和布局组件", "不要另建只用于演示的页面或路由", "只写应用里真实存在"} {
		if !strings.Contains(spec.Brief, want) {
			t.Errorf("code design brief missing %q:\n%s", want, spec.Brief)
		}
	}

	// Non-retryable failure parks immediately without queueing a retry.
	reason := "项目没有可预览的服务：在验收配方里加一个 preview 服务，或者把设计方式改成独立原型"
	if err := s.FinishRun(sp, spec.RunID, RunResult{Outcome: "failed", Summary: reason, NoRetry: true}); err != nil {
		t.Fatal(err)
	}
	parked, _ := s.Task(designID)
	if parked.State != "parked" || parked.ParkedReason != reason || parked.ReworkCount != 0 {
		t.Fatalf("parked task = %+v", parked)
	}
	if next, err := s.NextRun(sp); err != nil || next != nil {
		t.Fatalf("expected no retry run queued, got %+v, err=%v", next, err)
	}

	// After retry, a succeeded code-mode design run (branch + headSha, no HTML artifact) moves to awaiting_approval.
	if _, err := s.TaskAction(designID, "retry"); err != nil {
		t.Fatal(err)
	}
	spec2, err := s.NextRun(sp)
	if err != nil || spec2 == nil {
		t.Fatalf("NextRun after retry = %+v, err=%v", spec2, err)
	}
	if err := s.FinishRun(sp, spec2.RunID, RunResult{
		Outcome:     "succeeded",
		Summary:     "完成了新设置页布局",
		Branch:      designTask.Branch,
		HeadSHA:     "deadbeef1234",
		Commits:     1,
		Pushed:      true,
		Screenshots: []model.Screenshot{{Name: "home", Viewport: 375, ArtifactID: "A-1"}, {Name: "home", Viewport: 1280, ArtifactID: "A-2"}},
	}); err != nil {
		t.Fatal(err)
	}
	waiting, _ := s.Task(designID)
	if waiting.State != "awaiting_approval" || waiting.PrototypeID == "" {
		t.Fatalf("after succeeded code design: %+v", waiting)
	}
	res2, err := s.RunResultOf(spec2.RunID)
	if err != nil || res2.Branch != designTask.Branch || res2.HeadSHA != "deadbeef1234" || len(res2.Screenshots) != 2 {
		t.Fatalf("RunResultOf = %+v, err=%v", res2, err)
	}
}

// TestPrototypeSchemaV15ToV16Migration verifies upgrading a real v15 SQLite DB to v16 preserves
// existing prototype rows and lets code-mode prototypes store branch + commit_sha with empty/NULL html_artifact.
func TestPrototypeSchemaV15ToV16Migration(t *testing.T) {
	path := filepath.Join(t.TempDir(), "v15.db")
	db, err := sql.Open("sqlite", "file:"+path+"?_pragma=foreign_keys(1)")
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 15; i++ {
		if _, err := db.Exec(migrations[i]); err != nil {
			db.Close()
			t.Fatalf("apply schema v%d: %v", i+1, err)
		}
	}
	if _, err := db.Exec("PRAGMA user_version = 15"); err != nil {
		db.Close()
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO projects(id,name,repo,target_branch,settings,created) VALUES('p1','P1','https://github.com/you/app.git','main','{"designMode":"code"}',1000)`); err != nil {
		db.Close()
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO tasks(id,project_id,kind,title,state,bot_id,updated) VALUES('T-1','p1','design','设计：旧任务','awaiting_approval','',1000)`); err != nil {
		db.Close()
		t.Fatal(err)
	}
	if _, err := db.Exec(`INSERT INTO prototypes(id,task_id,version,run_id,html_artifact,notes_artifact,note,screenshots,state,feedback,created) VALUES('P-1','T-1',1,'R-1','A-1','','旧原型','[]','draft','',1000)`); err != nil {
		db.Close()
		t.Fatal(err)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}

	s, err := Open(path)
	if err != nil {
		t.Fatalf("Open v15 db: %v", err)
	}
	defer s.Close()

	var uv int
	if err := s.db.QueryRow("PRAGMA user_version").Scan(&uv); err != nil || uv != len(migrations) {
		t.Fatalf("user_version = %d, want %d (err=%v)", uv, len(migrations), err)
	}
	oldProto, err := s.Prototype("P-1")
	if err != nil || oldProto.HTML != "A-1" || oldProto.Branch != "" || oldProto.CommitSHA != "" {
		t.Fatalf("migrated P-1 = %+v, err=%v", oldProto, err)
	}

	// Code-mode prototype with NULL html_artifact + branch + commit_sha must succeed and scan cleanly.
	if _, err := s.db.Exec(`INSERT INTO prototypes(id,task_id,version,run_id,html_artifact,note,screenshots,state,branch,commit_sha,created) VALUES('P-2','T-1',2,'R-2',NULL,'代码模式设计','[]','draft','cadora/T-1','abcdef1234567',2000)`); err != nil {
		t.Fatalf("insert code-mode prototype with NULL html_artifact: %v", err)
	}
	codeProto, err := s.Prototype("P-2")
	if err != nil {
		t.Fatalf("Prototype(P-2): %v", err)
	}
	if codeProto.HTML != "" || codeProto.Branch != "cadora/T-1" || codeProto.CommitSHA != "abcdef1234567" || codeProto.CommitURL != "https://github.com/you/app/commit/abcdef1234567" {
		t.Fatalf("codeProto = %+v", codeProto)
	}
}

func TestCommitWebURL(t *testing.T) {
	cases := []struct {
		repo string
		sha  string
		want string
	}{
		{"https://github.com/you/app.git", "deadbeef1234", "https://github.com/you/app/commit/deadbeef1234"},
		{"https://github.com/you/app", "deadbeef1234", "https://github.com/you/app/commit/deadbeef1234"},
		{"git@github.com:you/app.git", "deadbeef1234", "https://github.com/you/app/commit/deadbeef1234"},
		{"ssh://git@github.com/you/app.git", "deadbeef1234", "https://github.com/you/app/commit/deadbeef1234"},
		{"github.com/you/companion-chat", "deadbeef1234", "https://github.com/you/companion-chat/commit/deadbeef1234"},
		{"https://gitlab.example.com/team/sub/app.git", "deadbeef1234", "https://gitlab.example.com/team/sub/app/-/commit/deadbeef1234"},
		{"http://gitea.local:3000/you/app.git", "deadbeef1234", "http://gitea.local:3000/you/app/commit/deadbeef1234"},
		{"file:///tmp/origin.git", "deadbeef1234", ""},
		{"/tmp/origin.git", "deadbeef1234", ""},
		{"https://github.com/you/app.git", "", ""},
	}
	for _, tc := range cases {
		if got := CommitWebURL(tc.repo, tc.sha); got != tc.want {
			t.Errorf("CommitWebURL(%q, %q) = %q, want %q", tc.repo, tc.sha, got, tc.want)
		}
	}
}

// TestCodeDesignConfirmFeedbackAndDevHandoff verifies C1, C2, C3/C4 (store level), and C6 (prototype mode untouched).
func TestCodeDesignConfirmFeedbackAndDevHandoff(t *testing.T) {
	s, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer s.Close()

	if _, err := s.CreateProject("codeproj", "CodeProj", "git@github.com:you/codeproj.git", "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveSettings("codeproj", json.RawMessage(`{"designMode":"code"}`)); err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateProject("protoproj", "ProtoProj", "git@github.com:you/protoproj.git", "main"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.SaveSettings("protoproj", json.RawMessage(`{"designMode":"prototype"}`)); err != nil {
		t.Fatal(err)
	}

	code, _ := s.CreateInvite()
	sp, _, err := s.JoinSpace(code, "mac", 2, nil, Detected{CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}, Features: []string{FeatureDesignCode}})
	if err != nil {
		t.Fatal(err)
	}
	s.AssignSpace("codeproj", sp)
	s.AssignSpace("protoproj", sp)

	// ---- Code mode: v1 -> feedback -> v2 -> approve -> dev NextRun ----
	devTask, err := s.CreateTask("codeproj", NewTask{
		Title:    "收藏夹功能",
		Brief:    "支持消息收藏和列表展示",
		Bot:      "codeproj-dev-1",
		Criteria: []model.Criterion{{Text: "当点击收藏时，应加入收藏夹"}},
		Design:   true,
	})
	if err != nil {
		t.Fatal(err)
	}
	designID := devTask.Deps[0]

	spec1, err := s.NextRun(sp)
	if err != nil || spec1 == nil || spec1.TaskID != designID || spec1.DesignMode != model.DesignModeCode {
		t.Fatalf("v1 spec = %+v, err=%v", spec1, err)
	}
	designBranch := spec1.Repo.Branch
	if err := s.FinishRun(sp, spec1.RunID, RunResult{
		Outcome:     "succeeded",
		Summary:     "完成收藏夹第一版界面",
		Branch:      designBranch,
		HeadSHA:     "1111111aaaaaaa",
		Commits:     1,
		Pushed:      true,
		Screenshots: []model.Screenshot{{Name: "fav", Viewport: 375, ArtifactID: "A-10"}, {Name: "fav", Viewport: 1280, ArtifactID: "A-11"}},
	}); err != nil {
		t.Fatal(err)
	}

	d1, _ := s.Task(designID)
	p1, err := s.Prototype(d1.PrototypeID)
	if err != nil {
		t.Fatal(err)
	}
	if p1.Version != 1 || p1.HTML != "" || p1.Branch != designBranch || p1.CommitSHA != "1111111aaaaaaa" || p1.CommitURL != "https://github.com/you/codeproj/commit/1111111aaaaaaa" || len(p1.Screenshots) != 2 {
		t.Fatalf("p1 = %+v", p1)
	}

	// Verify C1: chat card carries branch, commitSha, commitUrl, screenshots and inbox does not link to HTML view.
	pmMsgs, _ := s.Messages("pm:codeproj")
	var v1Card map[string]any
	for _, m := range pmMsgs {
		if m.Kind == "prototype" && m.Body["prototypeId"] == p1.ID {
			v1Card = m.Body
		}
	}
	if v1Card == nil || v1Card["branch"] != designBranch || v1Card["commitSha"] != "1111111aaaaaaa" || v1Card["commitUrl"] != "https://github.com/you/codeproj/commit/1111111aaaaaaa" {
		t.Fatalf("v1 chat card = %+v", v1Card)
	}
	inboxItems, _ := s.Inbox()
	for _, it := range inboxItems {
		if it.TaskID == designID {
			if it.PrototypeID != "" {
				t.Fatalf("code-mode inbox item must not route to /proto HTML viewer, got %+v", it)
			}
		}
	}

	// Verify C2: feedback schedules v2 on the SAME branch with feedback in brief.
	s.DataDir = t.TempDir()
	raw, err := base64.StdEncoding.DecodeString("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
	if err != nil {
		t.Fatal(err)
	}
	var ids []string
	for range 4 {
		im, err := s.AddImage("group:codeproj", "反馈.png", raw)
		if err != nil {
			t.Fatal(err)
		}
		ids = append([]string{im.ID}, ids...)
	}
	if _, err := s.PrototypeFeedback(designID, "测试", append(ids, "extra")...); err == nil || !strings.Contains(err.Error(), "最多 4 张") {
		t.Fatalf("over limit: %v", err)
	}
	if _, err := s.PrototypeFeedback(designID, "测试", ids[0], "missing"); err == nil {
		t.Fatal("invalid image accepted")
	}
	if _, err := s.PrototypeFeedback(designID, "空状态加一个返回按钮", ids...); err != nil {
		t.Fatal(err)
	}
	spec2, err := s.NextRun(sp)
	if err != nil || spec2 == nil || spec2.TaskID != designID {
		t.Fatalf("v2 spec = %+v, err=%v", spec2, err)
	}
	page, _, err := s.MessagesPage("group:codeproj", 100, "")
	if err != nil {
		t.Fatal(err)
	}
	progress := 0
	for _, m := range page {
		if m.Kind == "result" && m.Body["phase"] == "progress" && m.Body["taskId"] == designID {
			progress++
			if m.Body["designVersion"] != 2 || !strings.Contains(fmt.Sprint(m.Body["designRuntime"]), "mac") || m.At <= 0 {
				t.Fatalf("wrong design progress: %+v", m)
			}
		}
	}
	if progress != 1 {
		t.Fatalf("got %d active design rows", progress)
	}
	saved, err := s.Prototype(p1.ID)
	if err != nil || len(saved.FeedbackImages) != 4 || len(spec2.Files) != 4 {
		t.Fatalf("saved=%+v, files=%+v err=%v", saved, spec2.Files, err)
	}
	for i, id := range ids {
		f := spec2.Files[i]
		if saved.FeedbackImages[i].ID != id || !f.InputImage || f.ArtifactID != id || !strings.Contains(spec2.Brief, "{{file:"+f.Path+"}}") {
			t.Fatalf("image %d: %+v, %+v", i, saved.FeedbackImages[i], f)
		}
	}
	if spec2.DesignMode != model.DesignModeCode || spec2.Repo.Branch != designBranch {
		t.Fatalf("v2 must stay on same branch %s in code mode: %+v", designBranch, spec2)
	}
	if !strings.Contains(spec2.Brief, "空状态加一个返回按钮") {
		t.Fatalf("v2 brief missing feedback:\n%s", spec2.Brief)
	}
	if err := s.FinishRun(sp, spec2.RunID, RunResult{
		Outcome:     "succeeded",
		Summary:     "空状态已补返回按钮",
		Branch:      designBranch,
		HeadSHA:     "2222222bbbbbbb",
		Commits:     1,
		Pushed:      true,
		Screenshots: []model.Screenshot{{Name: "fav", Viewport: 375, ArtifactID: "A-20"}},
	}); err != nil {
		t.Fatal(err)
	}
	d2, _ := s.Task(designID)
	p2, err := s.Prototype(d2.PrototypeID)
	if err != nil || p2.Version != 2 || len(p2.FeedbackImages) != 0 || p2.Branch != designBranch || p2.CommitSHA != "2222222bbbbbbb" {
		t.Fatalf("p2 = %+v, err=%v", p2, err)
	}

	// Approve v2: design task becomes done (never integrates), v1 stays rejected, dev task gets StartBranch + code-mode brief (C3/C4).
	if _, err := s.TaskAction(designID, "approve"); err != nil {
		t.Fatal(err)
	}
	doneDesign, _ := s.Task(designID)
	if doneDesign.State != "done" {
		t.Fatalf("approved design task state = %s, want done", doneDesign.State)
	}
	designRuns, _ := s.Runs(designID)
	for _, r := range designRuns {
		if r.Kind == "integrate" || r.Kind == "verify" {
			t.Fatalf("design task must not queue %s run: %+v", r.Kind, designRuns)
		}
	}
	pmMsgs, _ = s.Messages("pm:codeproj")
	for _, m := range pmMsgs {
		if m.Kind != "prototype" {
			continue
		}
		if m.Body["prototypeId"] == p1.ID && m.Body["state"] != "rejected" {
			t.Fatalf("v1 card should remain rejected after v2 approval, got %+v", m.Body)
		}
		if m.Body["prototypeId"] == p2.ID && m.Body["state"] != "approved" {
			t.Fatalf("v2 card should be approved, got %+v", m.Body)
		}
	}

	page, _, err = s.MessagesPage("group:codeproj", 100, "")
	if err != nil {
		t.Fatal(err)
	}
	foundDelivery := false
	for _, m := range page {
		if m.Body["designVersion"] != nil {
			t.Fatal("completed design still ticking")
		}
		if m.Kind == "prototype" && m.Body["prototypeId"] == p2.ID {
			foundDelivery = m.Body["handoffBotId"] == devTask.BotID && m.Body["branch"] == designBranch &&
				m.Body["commitSha"] == p2.CommitSHA && strings.Contains(fmt.Sprint(m.Body["review"]), "空状态加一个返回按钮")
		}
	}
	if !foundDelivery {
		t.Fatal("missing group design delivery")
	}
	devSpec, err := s.NextRun(sp)
	if err != nil || devSpec == nil || devSpec.TaskID != devTask.ID || devSpec.Kind != "dev" {
		t.Fatalf("dev spec = %+v, err=%v", devSpec, err)
	}
	group, err := s.Messages("group:codeproj")
	if err != nil || len(group) == 0 {
		t.Fatalf("missing group timeline: %v", err)
	}
	start := group[len(group)-1].Body
	if sp, _ := start["speaker"].(map[string]any); start["taskId"] != devTask.ID || !strings.Contains(fmt.Sprint(start["text"]), "我接过 "+devTask.ID+" 的设计") || sp["role"] != "dev" {
		t.Fatalf("missing design handoff: %+v", start)
	}
	if devSpec.Repo.StartBranch != designBranch {
		t.Fatalf("dev spec StartBranch = %q, want %q", devSpec.Repo.StartBranch, designBranch)
	}
	if len(devSpec.Files) != 0 {
		t.Fatalf("code-mode dev spec must not attach HTML prototype file: %+v", devSpec.Files)
	}
	for _, want := range []string{"2222222", "在已有界面上接真实数据", "不要重写界面"} {
		if !strings.Contains(devSpec.Brief, want) {
			t.Errorf("code-mode dev brief missing %q:\n%s", want, devSpec.Brief)
		}
	}
	if strings.Contains(devSpec.Brief, "按原型实现") {
		t.Errorf("code-mode dev brief must not say 按原型实现:\n%s", devSpec.Brief)
	}

	// ---- Prototype mode (C6): confirm behavior is unchanged ----
	protoDev, err := s.CreateTask("protoproj", NewTask{
		Title:    "旧原型任务",
		Brief:    "保持原型流程不变",
		Bot:      "protoproj-dev-1",
		Criteria: []model.Criterion{{Text: "当打开页面时，应按原型呈现"}},
		Design:   true,
	})
	if err != nil {
		t.Fatal(err)
	}
	protoDesignID := protoDev.Deps[0]
	pSpec, err := s.NextRun(sp)
	if err != nil || pSpec == nil || pSpec.TaskID != protoDesignID || pSpec.DesignMode != model.DesignModePrototype {
		t.Fatalf("prototype design spec = %+v, err=%v", pSpec, err)
	}
	notesID, err := s.AddArtifact(sp, pSpec.RunID, "notes.md", []byte("按卡片做。\n\n## 设计规范更新\n- 卡片圆角用 --ui-radius-2\n"))
	if err != nil {
		t.Fatal(err)
	}
	if err := s.FinishRun(sp, pSpec.RunID, RunResult{
		Outcome:           "succeeded",
		Summary:           "原型做好了",
		PrototypeArtifact: "A-html-1",
		NotesArtifact:     notesID,
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := s.TaskAction(protoDesignID, "approve"); err != nil {
		t.Fatal(err)
	}
	// Finish codeproj dev run so space slot is free, then pick protoproj dev run.
	s.FinishRun(sp, devSpec.RunID, RunResult{Outcome: "succeeded", Summary: "done", Commits: 1, HeadSHA: "3333333"})
	// Verify run for codeproj dev task might come before protoproj dev run; drain until protoproj dev run appears.
	var protoDevSpec *RunSpec
	for i := 0; i < 4; i++ {
		next, err := s.NextRun(sp)
		if err != nil {
			t.Fatal(err)
		}
		if next == nil {
			break
		}
		if next.TaskID == protoDev.ID {
			protoDevSpec = next
			break
		}
		s.FinishRun(sp, next.RunID, RunResult{Outcome: "succeeded", Summary: "ok", NoRecipe: true})
	}
	if protoDevSpec == nil {
		t.Fatalf("expected prototype-mode dev spec for %s", protoDev.ID)
	}
	if protoDevSpec.Repo.StartBranch != "" {
		t.Fatalf("prototype-mode dev StartBranch = %q, want empty", protoDevSpec.Repo.StartBranch)
	}
	if len(protoDevSpec.Files) != 1 || protoDevSpec.Files[0].ArtifactID != "A-html-1" || protoDevSpec.Files[0].Path != "prototype/index.html" {
		t.Fatalf("prototype-mode dev files = %+v", protoDevSpec.Files)
	}
	if !strings.Contains(protoDevSpec.Brief, "按原型实现") {
		t.Fatalf("prototype-mode dev brief must keep 按原型实现:\n%s", protoDevSpec.Brief)
	}
	// The design's spec updates ride with the dev change into the one UI spec; no per-task spec proposal.
	for _, want := range []string{"卡片圆角用 --ui-radius-2", "ui-spec.md", "不要另建规范文件"} {
		if !strings.Contains(protoDevSpec.Brief, want) {
			t.Errorf("prototype-mode dev brief missing %q:\n%s", want, protoDevSpec.Brief)
		}
	}
	if open, _ := s.Proposals("open"); len(open) != 0 {
		t.Errorf("approving a design must not open a spec proposal: %+v", open)
	}
}

func TestPrototypeReworkKeepsDesignRunKind(t *testing.T) {
	for _, action := range []string{"continue", "back", "retry", "resume", "sweep"} {
		t.Run(action, func(t *testing.T) {
			s, sp := schedSetup(t)
			if _, err := s.SaveSettings("demo", json.RawMessage(`{"designMode":"prototype","reworkCap":1}`)); err != nil {
				t.Fatal(err)
			}
			dev, err := s.CreateTask("demo", NewTask{Title: "New page", Bot: "demo-dev-1", Design: true})
			if err != nil || len(dev.Deps) != 1 {
				t.Fatalf("setup design dependency: %+v %v", dev, err)
			}
			designID := dev.Deps[0]
			first, err := s.NextRun(sp)
			if err != nil || first == nil || first.TaskID != designID || first.Kind != "design" {
				t.Fatalf("first design run: %+v %v", first, err)
			}
			if err := s.FinishRun(sp, first.RunID, RunResult{Outcome: "failed", Summary: "prototype did not build"}); err != nil {
				t.Fatal(err)
			}
			if action == "continue" {
				decisions, err := s.Decisions("open")
				if err != nil || len(decisions) != 1 || decisions[0].TaskID != designID {
					t.Fatalf("expected rework decision: %+v %v", decisions, err)
				}
				if _, err := s.Decide(decisions[0].ID, "continue"); err != nil {
					t.Fatal(err)
				}
			} else {
				if action == "retry" || action == "resume" || action == "sweep" {
					// A previous version put a dev run on this prototype task.
					s.testExec(t, `INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started,created,attempt,summary)
						SELECT 'wrong-kind',task_id,'dev',bot_id,'',engine,'queued',0,created+1,1,'' FROM runs WHERE id=?`, first.RunID)
				}
				if action == "sweep" {
					s.testExec(t, "UPDATE tasks SET state='developing' WHERE id=?", designID)
					if bad, err := s.NextRun(sp); err != nil || bad != nil {
						t.Fatalf("must not claim the stale dev run or start the dependent task: %+v %v", bad, err)
					}
					if err := s.Sweep(); err != nil {
						t.Fatal(err)
					}
				} else {
					if action == "resume" {
						if _, err := s.TaskAction(designID, "pause"); err != nil {
							t.Fatal(err)
						}
					}
					if _, err := s.TaskAction(designID, action); err != nil {
						t.Fatal(err)
					}
				}
			}
			spec, err := s.NextRun(sp)
			if err != nil || spec == nil || spec.TaskID != designID || spec.Kind != "design" ||
				spec.DesignMode != model.DesignModePrototype || spec.Repo.Branch != "" {
				t.Fatalf("expected the same prototype task with a detached workspace: %+v %v", spec, err)
			}
			if pending, err := s.Task(dev.ID); err != nil || pending.State != "ready" {
				t.Fatalf("developer must wait for design approval: %+v %v", pending, err)
			}
		})
	}
}
