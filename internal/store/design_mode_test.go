package store

import (
	"database/sql"
	"encoding/json"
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
	sp, _, err := s.JoinSpace(code, "mac", 2, nil, Detected{CPUs: 4, MemoryM: 8192, Engines: []string{"claude"}})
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
	for _, want := range []string{"web/src/mock/", "不接后端、不改服务端代码", "{{prototype_dir}}/pages.txt"} {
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
