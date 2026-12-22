package store

import (
	"crypto/rand"
	"database/sql"
	"errors"
	"fmt"
	"net/url"
	"os"
	"strings"
	"unicode/utf8"

	"cadora/internal/brand"
	"cadora/internal/model"
)

// Design stage (design §8): in prototype mode a design task produces an interactive HTML prototype in the
// artifact store; in code mode it commits UI code on the design task's branch and captures screenshots.
// The person approves it or sends feedback (a new version); on approval the dev tasks that depend on it start.

type Prototype struct {
	ID             string             `json:"id"`
	TaskID         string             `json:"taskId"`
	Version        int                `json:"version"`
	State          string             `json:"state"` // draft, approved, rejected
	Note           string             `json:"note"`
	FeedbackImages []Image            `json:"feedbackImages,omitempty"`
	Feedback       string             `json:"feedback,omitempty"`
	HTML           string             `json:"htmlArtifact,omitempty"`
	Branch         string             `json:"branch,omitempty"`
	CommitSHA      string             `json:"commitSha,omitempty"`
	CommitURL      string             `json:"commitUrl,omitempty"`
	Notes          string             `json:"notes,omitempty"` // the design notes (markdown), when small enough
	Screenshots    []model.Screenshot `json:"screenshots"`
	Created        int64              `json:"created"`
	// SiteURL is where a code-mode design's clickable preview is served (its entry page), when there is one.
	SiteURL string `json:"siteUrl,omitempty"`
	// PMReview is what PM made of this version (review_prototype), nil before PM looked.
	PMReview *PrototypeReview `json:"pmReview,omitempty"`
}

// PrototypeReview is PM's review of one prototype version.
type PrototypeReview struct {
	Verdict string       `json:"verdict"` // pass, back
	Summary string       `json:"summary"` // one line: the recommendation and the main reason
	Notes   []RejectNote `json:"notes,omitempty"`
	At      int64        `json:"at"`
	// SentBack: the prototype was held for PM (prototype_gate.go) and this review sent it back to the
	// design bot without asking the person. Not stored.
	SentBack bool `json:"sentBack,omitempty"`
}

// SitePath is the URL prefix clickable code-mode previews are served under: SitePath + token + "/" + file.
const SitePath = "/api/v1/prototype-sites/"

// PrototypeSite finds the clickable preview served under token: its prototype and .tar.gz artifact file.
func (s *Store) PrototypeSite(token string) (protoID, archive string, err error) {
	var artifact string
	if token == "" {
		return "", "", notFound("preview", token)
	}
	err = s.db.QueryRow("SELECT id, site_artifact FROM prototypes WHERE site_token=? AND site_artifact<>''", token).Scan(&protoID, &artifact)
	if errors.Is(err, sql.ErrNoRows) {
		return "", "", notFound("preview", token)
	}
	if err != nil {
		return "", "", err
	}
	archive, _, err = s.Artifact(artifact)
	return protoID, archive, err
}

// Prototype returns one prototype with its notes text and commit link (when applicable).
func (s *Store) Prototype(id string) (*Prototype, error) {
	var p Prototype
	var shots, notesArtifact, repo, siteArtifact, siteToken string
	var review string
	err := s.db.QueryRow(`SELECT p.id, p.task_id, p.version, p.state, p.note, p.feedback, COALESCE(p.html_artifact,''), p.notes_artifact, p.screenshots, p.branch, p.commit_sha, p.created, COALESCE(pr.repo,''), p.site_artifact, p.site_token, p.pm_review
		FROM prototypes p LEFT JOIN tasks t ON t.id=p.task_id LEFT JOIN projects pr ON pr.id=t.project_id WHERE p.id=?`, id).
		Scan(&p.ID, &p.TaskID, &p.Version, &p.State, &p.Note, &p.Feedback, &p.HTML, &notesArtifact, &shots, &p.Branch, &p.CommitSHA, &p.Created, &repo, &siteArtifact, &siteToken, &review)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("prototype", id)
	}
	if err != nil {
		return nil, err
	}
	if p.Feedback != "" {
		p.FeedbackImages, err = feedbackImages(s.db, id)
		if err != nil {
			return nil, err
		}
	}
	p.Screenshots = []model.Screenshot{}
	decodeJSON(shots, &p.Screenshots)
	if review != "" {
		p.PMReview = &PrototypeReview{}
		decodeJSON(review, p.PMReview)
	}
	if siteArtifact != "" && siteToken != "" {
		p.SiteURL = SitePath + siteToken + "/index.html"
	}
	if p.CommitSHA != "" && repo != "" {
		p.CommitURL = CommitWebURL(repo, p.CommitSHA)
	}
	if notesArtifact != "" {
		if path, _, err := s.Artifact(notesArtifact); err == nil {
			if raw, err := os.ReadFile(path); err == nil && len(raw) <= 16<<10 {
				p.Notes = string(raw)
			}
		}
	}
	return &p, nil
}

// CommitWebURL turns a remote git repository URL and commit SHA into a browseable web commit URL.
// It returns "" for local filesystem paths or repositories whose host cannot be determined.
func CommitWebURL(repo, sha string) string {
	repo = strings.TrimSpace(repo)
	sha = strings.TrimSpace(sha)
	if repo == "" || sha == "" || strings.ContainsAny(sha, " /\\?#") {
		return ""
	}
	var scheme, host, repoPath string
	switch {
	case strings.Contains(repo, "://"):
		u, err := url.Parse(repo)
		if err != nil || u.Scheme == "file" || u.Host == "" {
			return ""
		}
		if u.Scheme == "http" {
			scheme = "http"
			host = u.Host
		} else {
			scheme = "https"
			host = u.Hostname()
		}
		repoPath = strings.Trim(u.Path, "/")
	case strings.HasPrefix(repo, "/") || strings.HasPrefix(repo, "./") || strings.HasPrefix(repo, "../"):
		return ""
	default:
		// scp-like syntax: [user@]host:owner/repo[.git]
		colon := strings.Index(repo, ":")
		if colon > 0 && !strings.Contains(repo[:colon], "/") {
			h := repo[:colon]
			if at := strings.LastIndex(h, "@"); at >= 0 {
				h = h[at+1:]
			}
			scheme = "https"
			host = strings.Trim(h, "[]")
			repoPath = strings.Trim(repo[colon+1:], "/")
		} else if slash := strings.Index(repo, "/"); slash > 0 && strings.Contains(repo[:slash], ".") {
			// host/owner/repo (e.g. "github.com/you/app")
			scheme = "https"
			host = repo[:slash]
			repoPath = strings.Trim(repo[slash+1:], "/")
		} else {
			return ""
		}
	}
	repoPath = strings.TrimSuffix(repoPath, ".git")
	repoPath = strings.Trim(repoPath, "/")
	if host == "" || repoPath == "" || !strings.Contains(repoPath, "/") {
		return ""
	}
	seg := "/commit/"
	if strings.Contains(strings.ToLower(host), "gitlab") {
		seg = "/-/commit/"
	}
	return scheme + "://" + host + "/" + repoPath + seg + sha
}

// designBot is the project's first enabled design bot that can run on a space.
func designBot(tx *sql.Tx, projectID string) (id, name string) {
	tx.QueryRow("SELECT id, name FROM bots WHERE project_id=? AND role='design' AND enabled=1 AND deleted=0 AND engine_key<>'' ORDER BY position LIMIT 1", projectID).Scan(&id, &name)
	return
}

// createDesignTask adds the design task in front of a dev task. It returns "" when the project has designMode
// set to off or no design bot (then the dev task simply starts on its own).
func (s *Store) createDesignTask(tx *sql.Tx, now int64, projectID string, in NewTask, criteria []model.Criterion, settings model.ProjectSettings, cards *dispatchBatch) (string, error) {
	mode := settings.EffectiveDesignMode()
	if mode == model.DesignModeOff {
		return "", nil
	}
	bot, _ := designBot(tx, projectID)
	if bot == "" {
		return "", nil
	}
	id, err := nextFreeID(tx, "task", "T-", "tasks")
	if err != nil {
		return "", err
	}
	title, brief := "设计："+in.Title, in.Brief
	if sc := in.DesignScope; sc != nil {
		if t := strings.TrimSpace(sc.Title); t != "" {
			title = "设计：" + t
		}
		if b := strings.TrimSpace(sc.Brief); b != "" {
			brief = b
		}
		if len(sc.Criteria) > 0 {
			criteria = make([]model.Criterion, len(sc.Criteria))
			for i, c := range sc.Criteria {
				criteria[i] = model.Criterion{ID: fmt.Sprintf("C%d", i+1), Text: c.Text, AutoGenerated: in.By == "pm"}
			}
		}
	}
	if utf8.RuneCountInString(title) > 120 {
		title = string([]rune(title)[:120])
	}
	branch := ""
	if mode == model.DesignModeCode {
		branch = brand.BranchPrefix + id
	}
	if _, err := tx.Exec("INSERT INTO tasks("+taskCols+") VALUES(?,?,'design',?,'ready','',?,?,'[]',0,?,'','','','[]',?,?,'[]','','[]')",
		id, projectID, title, bot, encodeJSON(criteria), branch, now, brief); err != nil {
		return "", err
	}
	if _, err := tx.Exec("UPDATE tasks SET parent_id=?, design_reason=?, ref_images=? WHERE id=?", in.Parent, in.DesignReason, encodeJSON(orEmpty(in.Images)), id); err != nil {
		return "", err
	}
	// The design task enters with the dev task's priority and labels; its size is the default.
	if err := enqueue(tx, id, in.Priority, "medium"); err != nil {
		return "", err
	}
	if err := setLabels(tx, id, in.Labels); err != nil {
		return "", err
	}
	if err := queueRun(tx, now, id, "design", bot, 1); err != nil {
		return "", err
	}
	note := "有界面改动，先出可点的原型，他确认后再开发。" + truncate(brief, 100)
	if mode == model.DesignModeCode {
		note = "有界面改动，先在代码分支里做好界面，他确认后再接真实数据。" + truncate(brief, 100)
	}
	cards.add(id, title, bot, note, len(criteria))
	return id, err
}

// renderDesignBrief is the design bot's instructions.
func renderDesignBrief(taskID, title, brief string, criteria []model.Criterion, feedback string, revision bool) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# 设计任务 %s：%s\n\n", taskID, title)
	if brief != "" {
		b.WriteString(brief + "\n\n")
	}
	if len(criteria) > 0 {
		b.WriteString("## 验收标准（原型要能演示这些）\n")
		for _, c := range criteria {
			fmt.Fprintf(&b, "- %s：%s\n", c.ID, c.Text)
		}
		b.WriteString("\n")
	}
	if feedback != "" {
		b.WriteString("## 他对上一版原型的修改意见\n" + feedback + "\n\n")
		if revision {
			b.WriteString("上一版原型在 {{file:previous.html}}，在它的基础上改。\n\n")
		}
	}
	b.WriteString(`## 交付
- 只交付原型，不要改仓库里的任何文件，不要 git commit。
- 把可交互的原型写到 {{prototype_dir}}/index.html：一个文件，CSS 和 JS 都内联，不引用任何外部资源（字体、脚本、图片都不行，图片用 CSS 或内联 SVG）。
- 手机优先（375px 宽也要好用），桌面宽度下布局合理；用真实的中文文案，不要用占位文字。
- 关键状态都要能看到：正常、空、加载中、出错（可以在页面上放一个切换器）。
- 先看看仓库里现有的界面风格和设计规范（.cadora/design/、docs/ 下的前端或设计规范、现有页面的样式），原型要和它们一致。
- 再写 {{prototype_dir}}/notes.md：两三句话说明设计思路；如果这次定下了新的颜色、间距、组件用法，列在「设计规范更新」下面（开发任务会把它并进项目的 UI 规范）。
- 规范里没有的控件照样做出来，新增的规范条目写进「设计规范更新」；不要以「要先补规范」为理由不交。拿不到参考图时按任务说明里的文字要点做，并在说明里写明没拿到图。
- 做完后用两三句话说明原型做了什么（给不看代码的人看：不要写文件路径和技术细节），不要写确认类的话。
`)
	return b.String()
}

// renderCodeDesignBrief is the design bot's instructions in code mode: build the UI directly on the
// design task's branch with the project's real components and mock data.
func renderCodeDesignBrief(taskID, title, brief, branch string, criteria []model.Criterion, feedback string, revision bool) string {
	var b strings.Builder
	fmt.Fprintf(&b, "# 设计任务 %s：%s\n\n", taskID, title)
	if brief != "" {
		b.WriteString(brief + "\n\n")
	}
	if len(criteria) > 0 {
		b.WriteString("## 验收标准（界面要能演示这些）\n")
		for _, c := range criteria {
			fmt.Fprintf(&b, "- %s：%s\n", c.ID, c.Text)
		}
		b.WriteString("\n")
	}
	if feedback != "" {
		b.WriteString("## 他对上一版设计的修改意见\n" + feedback + "\n\n")
		if revision {
			b.WriteString("工作区已经在上一版设计的分支上，直接基于现有代码继续修改，不要从头重写。\n\n")
		}
	}
	b.WriteString(`## 做法：直接改真实界面
这里说的「设计」「原型」，指的是把应用本身的界面改成新设计，不是另做一个演示页。
- 直接修改现有的页面、路由和布局组件（比如现有的侧栏、群聊页、看板组件），改完后应用自己打开就是新界面。
- 不要另建只用于演示的页面或路由（比如 /t-59、/demo、/preview），不要另写一套平行的组件或样式表去「画」新界面，不要用 isMock 之类的开关只在假数据模式下显示新界面。
- 需要新组件时放进项目正常的组件目录，并在真实页面里用上；被新设计替换掉的旧组件，能删的删掉。
- 确认之后，开发 bot 会在你改好的这些页面上直接接真实数据，不会再重写界面，所以界面要做在它最终所在的位置。

`)
	b.WriteString("## 交付\n")
	if branch != "" {
		fmt.Fprintf(&b, "- 你在设计任务自己的分支 %s 上工作，只在这个分支上改代码，不要切换或修改其他分支，不要 push（空间会在你结束后自动提交并推送）。\n", branch)
	}
	b.WriteString(`- 用项目现有的组件库、样式体系和设计变量写界面，遵循仓库里的设计规范（.cadora/design/、docs/ 下的前端或设计规范、现有页面写法），不要另写独立 HTML 原型。
- 数据用项目已有的假数据（本仓库在 web/src/mock/，其他项目按仓库已有的 mock 数据组织方式扩展）；只做前端界面和假数据，不接后端、不改服务端代码。
- 手机优先（375px 宽也要好用），桌面宽度（1280px）下布局合理；用真实的中文文案，不要用占位文字。
- 把需要截图的页面路径每行一个写到 {{prototype_dir}}/pages.txt（例如 / 或 /#/inbox，按项目路由方式写）。只写应用里真实存在、用户平时会打开的页面，第一行写这次改动最主要的页面；他会在这些页面上点着验收。
- 如果这次定下了新的颜色、间距或组件用法，直接改进` + UISpecWhere + `：放进对应章节，和旧条目冲突就改写旧条目。不要另建规范文件，也不要按任务另起一节；它会和界面改动一起合进去。
- 规范里没有的控件照样做出来，顺手把新条目补进 UI 规范；不要以「要先补规范」为理由不交。拿不到参考图时按任务说明里的文字要点做，并在说明里写明没拿到图。
` + OutputsRule + `- 做完后用两三句话说明做了什么（给不看代码的人看：不要写文件路径和技术细节），不要写确认类的话。
`)
	return b.String()
}

// UISpecWhere names the project's one UI spec. Design conventions are edited into it in place; there is
// no per-task spec file.
const UISpecWhere = "项目唯一的 UI 规范（.cadora/design/ui-spec.md，没有就新建这一份）"

// designDevBriefSection tells the dev bot where the approved prototype is (prototype mode), and hands it
// the conventions the design settled so they reach the UI spec in the same change as the code.
func designDevBriefSection(specUpdates string) string {
	s := "## 设计稿\n他已经确认了原型：{{file:prototype/index.html}}（用浏览器打开就能点）。按原型实现布局、文案和交互，关键状态（空、加载中、出错）也要有。\n\n"
	if specUpdates != "" {
		s += "### 这次定下的设计规范\n" + specUpdates + "\n\n把这些改进" + UISpecWhere + "，和代码在同一个改动里提交：放进对应章节，和旧条目冲突就改写旧条目，已经写进去的不要重复。不要另建规范文件，也不要按任务另起一节。\n\n"
	}
	return s
}

// prototypeSpecUpdates is the "设计规范更新" part of a prototype's notes ("" when there is none).
func prototypeSpecUpdates(tx *sql.Tx, prototypeID string) string {
	var notesPath string
	tx.QueryRow("SELECT a.path FROM prototypes p JOIN artifacts a ON a.id=p.notes_artifact WHERE p.id=?", prototypeID).Scan(&notesPath)
	if notesPath == "" {
		return ""
	}
	raw, err := os.ReadFile(notesPath)
	if err != nil || len(raw) > 64<<10 {
		return ""
	}
	return designSpecUpdates(string(raw))
}

// codeDesignDevBriefSection tells the dev bot to build on the approved code-mode design branch without rewriting the UI.
func codeDesignDevBriefSection(branch, commitSHA string) string {
	ref := shortSHA(commitSHA)
	switch {
	case branch != "" && ref != "":
		return fmt.Sprintf("## 已确认的界面设计\n界面已经在分支 %s 上做好了（提交 %s），工作区已从这个提交开始。请在已有界面上接真实数据、补全状态，不要重写界面。\n\n", branch, ref)
	case ref != "":
		return fmt.Sprintf("## 已确认的界面设计\n界面已经在分支上做好了（提交 %s），工作区已从这个提交开始。请在已有界面上接真实数据、补全状态，不要重写界面。\n\n", ref)
	default:
		return fmt.Sprintf("## 已确认的界面设计\n界面已经在分支 %s 上做好了，工作区已从这个分支的最新提交开始。请在已有界面上接真实数据、补全状态，不要重写界面。\n\n", branch)
	}
}

// recordPrototype stores a design run's output and asks the person to look at it.
func (f *flowTx) recordPrototype(runID, botID string, r RunResult) error {
	var version int
	f.tx.QueryRow("SELECT COUNT(*) FROM prototypes WHERE task_id=?", f.t.ID).Scan(&version)
	version++
	id, err := nextFreeID(f.tx, "prototype", "P-", "prototypes")
	if err != nil {
		return err
	}
	branch := strings.TrimSpace(r.Branch)
	commitSHA := strings.TrimSpace(r.HeadSHA)
	if r.PrototypeArtifact == "" && branch == "" && commitSHA != "" {
		branch = f.t.Branch
	}
	isCode := r.PrototypeArtifact == "" && (branch != "" || commitSHA != "")
	fallback := "原型做好了"
	if isCode {
		fallback = "设计做好了"
	}
	note := truncate(firstNonEmpty(r.Summary, fallback), 90)
	if len(r.DomIssues) > 0 {
		note = truncate(note, 60) + "（自动检查：" + truncate(strings.Join(r.DomIssues, "；"), 80) + "）"
	}
	if _, err := f.tx.Exec("INSERT INTO prototypes(id,task_id,version,run_id,html_artifact,notes_artifact,note,screenshots,state,branch,commit_sha,created) VALUES(?,?,?,?,?,?,?,?,'draft',?,?,?)",
		id, f.t.ID, version, runID, r.PrototypeArtifact, r.NotesArtifact, note, encodeJSON(orEmpty(r.Screenshots)), branch, commitSHA, f.now); err != nil {
		return err
	}
	hasSite := false
	if r.SiteArtifact != "" {
		var owner string
		f.tx.QueryRow("SELECT run_id FROM artifacts WHERE id=?", r.SiteArtifact).Scan(&owner)
		if owner == runID { // only this run's own upload
			if _, err := f.tx.Exec("UPDATE prototypes SET site_artifact=?, site_token=? WHERE id=?", r.SiteArtifact, rand.Text(), id); err != nil {
				return err
			}
			hasSite = true
		}
	}
	if _, err := f.tx.Exec("UPDATE tasks SET state='awaiting_approval', prototype_id=?, summary=?, updated=? WHERE id=?", id, note, f.now, f.t.ID); err != nil {
		return err
	}
	repo := ""
	if f.p != nil {
		repo = f.p.Repo
	}
	if f.s != nil && f.s.PMGatesPrototypes {
		// Held for PM's review first (prototype_gate.go): the card goes out when PM passes it.
		_, err := f.tx.Exec("UPDATE prototypes SET pm_gate=? WHERE id=?", gatePending, id)
		return err
	}
	card := prototypeCard(f.t.ID, id, version, note, r.Screenshots, isCode, branch, commitSHA, repo, hasSite)
	return postPrototypeCard(f.tx, f.now, f.t.ProjectID, botID, card)
}

// approvePrototype finishes the design task and lets the dev tasks that waited for it start, with the prototype.
func (f *flowTx) approvePrototype() error {
	if f.t.PrototypeID == "" {
		return fail(409, "STATE", "%s has no prototype to approve", f.t.ID)
	}
	f.tx.Exec("UPDATE prototypes SET state='approved' WHERE id=?", f.t.PrototypeID)
	// No spec proposal here: the "设计规范更新" in the notes goes into the one UI spec together with the code
	// (code mode: the design bot edits it on the design branch; prototype mode: the dev brief carries it).
	f.tx.Exec("UPDATE tasks SET state='done', updated=? WHERE id=?", f.now, f.t.ID)
	if err := setPrototypeState(f.tx, f.t.ID, f.t.PrototypeID, "approved"); err != nil {
		return err
	}
	res, err := f.tx.Exec("UPDATE tasks SET prototype_id=?, updated=? WHERE project_id=? AND deps LIKE ? AND state NOT IN ('done','canceled')", f.t.PrototypeID, f.now, f.t.ProjectID, `%"`+f.t.ID+`"%`)
	if err != nil {
		return err
	}
	n, _ := res.RowsAffected()
	html, protoBranch, protoCommit := prototypeRef(f.tx, f.t.PrototypeID)
	isCode := html == "" && (protoBranch != "" || protoCommit != "")
	what := "原型"
	if isCode {
		what = "设计"
	}
	text := "好，" + f.t.ID + " 的" + what + "定下来了"
	if n > 0 {
		if isCode {
			text += "，开发任务会在设计分支上接着做"
		} else {
			text += "，按原型开发的任务我排上队了"
		}
	}
	return f.say("pm", chatLine{Text: text})
}

func feedbackImages(q interface {
	Query(string, ...any) (*sql.Rows, error)
}, id string) ([]Image, error) {
	rows, err := q.Query(`SELECT i.id,i.name,i.mime,i.size,i.width,i.height FROM prototype_feedback_images f
		JOIN images i ON i.id=f.image_id WHERE f.prototype_id=? ORDER BY f.position`, id)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var images []Image
	for rows.Next() {
		var im Image
		if err := rows.Scan(&im.ID, &im.Name, &im.Mime, &im.Size, &im.Width, &im.Height); err != nil {
			return nil, err
		}
		images = append(images, im)
	}
	return images, rows.Err()
}

// PrototypeFeedback sends the person's changes back to the design bot for a new version.
func (s *Store) PrototypeFeedback(taskID, feedback string, images ...string) (*model.Task, error) {
	if len(images) > MaxMessageImages {
		return nil, fail(400, "INVALID", "每条修改意见最多 %d 张图片", MaxMessageImages)
	}
	feedback = strings.TrimSpace(feedback)
	if feedback == "" || utf8.RuneCountInString(feedback) > 2000 {
		return nil, fail(400, "INVALID", "feedback must be 1 to 2000 characters")
	}
	return s.prototypeFeedback(taskID, feedback, images, nil)
}

// prototypeFeedback sends the prototype back with feedback (already checked); extra runs in the same
// transaction (RejectTask records its notes there).
func (s *Store) prototypeFeedback(taskID, feedback string, images []string, extra func(tx *sql.Tx, now int64, t *model.Task) error) (*model.Task, error) {
	return s.prototypeFeedbackBy(taskID, feedback, images, extra, false)
}

// prototypeFeedbackBy: pm marks feedback PM wrote after he agreed; the group chat says it was PM's.
func (s *Store) prototypeFeedbackBy(taskID, feedback string, images []string, extra func(tx *sql.Tx, now int64, t *model.Task) error, pm bool) (*model.Task, error) {
	t, err := s.Task(taskID)
	if err != nil {
		return nil, err
	}
	if t.State != "awaiting_approval" || t.PrototypeID == "" {
		return nil, fail(409, "STATE", "%s has no prototype waiting for you", taskID)
	}
	err = s.write([]string{TopicTasks, TopicMessages, TopicInbox}, func(tx *sql.Tx) error {
		now := s.now()
		html, protoBranch, protoCommit := prototypeRef(tx, t.PrototypeID)
		isCode := html == "" && (protoBranch != "" || protoCommit != "")
		result, err := tx.Exec(`UPDATE tasks SET state='ready', last_report=?, updated=?
			WHERE id=? AND state='awaiting_approval' AND prototype_id=?`, feedback, now, taskID, t.PrototypeID)
		if err != nil {
			return err
		}
		if n, _ := result.RowsAffected(); n != 1 {
			return fail(409, "STATE", "这版设计已处理，请查看最新版本")
		}
		// File-only demo prototypes have no database row until an attachment needs one.
		if len(images) > 0 && html == "" && !isCode {
			if _, err := tx.Exec(`INSERT INTO prototypes(id,task_id,version,note,created) VALUES(?,?,1,?,?) ON CONFLICT(id) DO NOTHING`, t.PrototypeID, taskID, t.Summary, now); err != nil {
				return err
			}
		}
		if _, err := tx.Exec("UPDATE prototypes SET state='rejected', feedback=? WHERE id=?", feedback, t.PrototypeID); err != nil {
			return err
		}
		if err := setPrototypeState(tx, taskID, t.PrototypeID, "rejected"); err != nil {
			return err
		}

		if extra != nil {
			if err := extra(tx, now, t); err != nil {
				return err
			}
		}
		if err := queueRun(tx, now, taskID, "design", t.BotID, 1); err != nil {
			return err
		}
		who := "他"
		if pm {
			who = "PM "
		}
		note := who + "看了原型，要改：" + truncate(feedback, 120)
		if isCode {
			note = who + "看了设计，要改：" + truncate(feedback, 120)
		}
		msg, err := insertMessage(tx, now, "group:"+t.ProjectID, "pm", "dispatch", map[string]any{"to": t.BotID, "taskId": taskID, "title": t.Title,
			"note": note, "criteria": len(t.Criteria), "rework": true})
		if err != nil {
			return err
		}
		if err := claimImages(tx, msg.ConversationID, msg.ID, images); err != nil {
			return err
		}
		for pos, id := range images {
			if _, err := tx.Exec("INSERT INTO prototype_feedback_images(prototype_id,position,image_id) VALUES(?,?,?)", t.PrototypeID, pos, id); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return s.Task(taskID)
}

// prototypeFile is the HTML artifact of a task's approved (or latest) prototype.
func prototypeFile(tx *sql.Tx, prototypeID string) string {
	html, _, _ := prototypeRef(tx, prototypeID)
	return html
}

// prototypeRef reads a prototype's HTML artifact (prototype mode) or branch & commit SHA (code mode).
func prototypeRef(tx *sql.Tx, prototypeID string) (html, branch, commitSHA string) {
	if prototypeID == "" {
		return "", "", ""
	}
	tx.QueryRow("SELECT COALESCE(html_artifact,''), branch, commit_sha FROM prototypes WHERE id=?", prototypeID).Scan(&html, &branch, &commitSHA)
	return
}

// TaskByPrototype finds the task that points at a prototype (demo data, where prototypes are plain files).
func (s *Store) TaskByPrototype(id string) (*model.Task, error) {
	t, err := scanTask(s.db.QueryRow("SELECT "+taskReadCols+" FROM tasks WHERE prototype_id=? ORDER BY kind='design' DESC LIMIT 1", id))
	if errors.Is(err, sql.ErrNoRows) {
		return nil, notFound("prototype", id)
	}
	return &t, err
}

// SkipDesign lets a task go to development without waiting for its prototype (T-20). It works from the
// dev task or from the design task in front of it, only while flow.SkipDesign allows it (the dev task has
// not started, the design is still open). The design task is canceled, the dev task drops it from its
// dependencies and is ready to be picked up, and both keep a record of who skipped it and when.
func (s *Store) SkipDesign(id, by string) (*model.Task, error) {
	by = strings.TrimSpace(by)
	if by == "" {
		by = "person"
	}
	err := s.write([]string{TopicTasks, TopicMessages, TopicInbox, TopicBots}, func(tx *sql.Tx) error {
		now := s.now()
		t, err := taskTx(tx, id)
		if err != nil {
			return err
		}
		related, err := s.designRelated(tx, t)
		if err != nil {
			return err
		}
		gate := designGate(t, related)
		if gate == nil {
			return fail(409, "STATE", "%s has no design stage to skip", id)
		}
		if !gate.Allowed {
			return fail(409, "STATE", "%s：%s", id, gate.Reason)
		}
		design, dev := gate.DesignTask, gate.DevTask
		designTask, devTask := t, t
		for i := range related {
			switch related[i].ID {
			case design:
				designTask = &related[i]
			case dev:
				devTask = &related[i]
			}
		}
		rec := encodeJSON(model.DesignSkip{By: by, At: now, DesignTask: design, DevTask: dev})

		// The design task stops: no more runs, no open questions, its prototype card no longer asks for approval.
		if err := cancelActive(tx, now, design); err != nil {
			return err
		}
		closeDecisions(tx, design)
		if _, err := tx.Exec("UPDATE tasks SET state='canceled', parked_reason='跳过设计', design_skip=?, updated=? WHERE id=?", rec, now, design); err != nil {
			return err
		}
		if designTask.PrototypeID != "" {
			res, err := tx.Exec("UPDATE prototypes SET state='skipped' WHERE id=? AND state='draft'", designTask.PrototypeID)
			if err != nil {
				return err
			}
			if changed, _ := res.RowsAffected(); changed > 0 {
				if err := setPrototypeState(tx, design, designTask.PrototypeID, "skipped"); err != nil {
					return err
				}
			}
		}

		// The dev task no longer waits for it.
		deps := []string{}
		for _, d := range devTask.Deps {
			if d != design {
				deps = append(deps, d)
			}
		}
		if _, err := tx.Exec("UPDATE tasks SET state='ready', deps=?, design_skip=?, updated=? WHERE id=?", encodeJSON(deps), rec, now, dev); err != nil {
			return err
		}
		if !hasActive(tx, dev) {
			if err := queueRun(tx, now, dev, "dev", devTask.BotID, 1); err != nil {
				return err
			}
		}
		// The person's own call, then PM says what it changes.
		if err := say(tx, now, t.ProjectID, "user", chatLine{Text: dev + " 不等设计了，直接开发吧", TaskID: dev}); err != nil {
			return err
		}
		return say(tx, now, t.ProjectID, "pm", chatLine{Text: fmt.Sprintf("好，%s 的设计我取消了，%s 直接排队开发", design, dev), TaskID: dev})
	})
	if err != nil {
		return nil, err
	}
	return s.Task(id)
}

// designChatCards decorates only the group page. The stored start event stays
// intact so a finished or retried run returns to its original chat sentence.
func (s *Store) designChatCards(project string, msgs []model.Message) {
	// announceStart writes the bot event with the run's start timestamp.
	type startKey struct {
		task, author string
		at           int64
	}
	starts := make(map[startKey]*model.Message)
	for i := range msgs {
		m := &msgs[i]
		task, _ := m.Body["taskId"].(string)
		if task == "" {
			continue
		}
		if m.Kind == "event" && strings.HasPrefix(m.Author, "bot:") {
			starts[startKey{task, m.Author, m.At}] = m
		}
		if m.Kind != "prototype" || m.Body["state"] != "approved" {
			continue
		}
		var bot, feedback string
		err := s.db.QueryRow(`SELECT
			COALESCE((SELECT bot_id FROM tasks WHERE project_id=? AND kind='dev'
				AND prototype_id=p.id AND state!='canceled' AND bot_id!='' ORDER BY id LIMIT 1),''),
			COALESCE((SELECT feedback FROM prototypes WHERE task_id=p.task_id AND version=p.version-1 AND state='rejected'),'')
			FROM prototypes p WHERE p.id=? AND p.task_id=?`, project, m.Body["prototypeId"], task).Scan(&bot, &feedback)
		if err != nil {
			continue
		}
		if bot != "" {
			m.Body["handoffBotId"] = bot
		}
		m.Body["review"] = "已通过"
		if feedback != "" {
			m.Body["review"] = "已通过。上一版修改意见：" + feedback
		}
	}
	if len(starts) == 0 {
		return
	}
	rows, err := s.db.Query(`SELECT r.task_id,r.bot_id,r.started,r.engine,COALESCE(sp.name,r.space_id), COALESCE(b.activity,''),
		(SELECT COUNT(*)+1 FROM prototypes p WHERE p.task_id=t.id)
		FROM tasks t JOIN runs r ON r.task_id=t.id LEFT JOIN spaces sp ON sp.id=r.space_id
		LEFT JOIN bots b ON b.id=r.bot_id AND b.current_task_id=r.task_id
		WHERE t.project_id=? AND t.state='designing' AND r.kind='design' AND r.state='running'`, project)
	if err != nil {
		return
	}
	defer rows.Close()
	for rows.Next() {
		var task, bot, engine, space, activity string
		var at int64
		var version int
		if rows.Scan(&task, &bot, &at, &engine, &space, &activity, &version) != nil {
			continue
		}
		if m := starts[startKey{task, botAuthor(bot), at}]; m != nil {
			m.Kind = "result"
			m.Body["phase"] = "progress"
			m.Body["designVersion"] = version
			m.Body["designRuntime"] = engine + " @ " + space
			m.Body["headline"] = activity
		}
	}
}

// MaxDomReturns is how many versions of a prototype the DOM check sends back by itself before the person
// sees it anyway (with the findings in the note).
const MaxDomReturns = 1

// domReturnNote starts the dispatch note of a prototype the DOM check sent back (not the person's send-back).
const domReturnNote = "自动检查发现原型有问题，退回重做（不算你打回）："

func (f *flowTx) domReturns() int {
	var n int
	f.tx.QueryRow("SELECT COUNT(*) FROM prototypes WHERE task_id=? AND state='rejected' AND feedback LIKE ?", f.t.ID, domReturnNote+"%").Scan(&n)
	return n
}

// returnPrototypeForDom keeps a prototype the DOM check found double scrollbars or a horizontal overflow in,
// as a rejected version, and sends it straight back to the design bot: the person never sees it.
func (f *flowTx) returnPrototypeForDom(runID, botID string, r RunResult) error {
	var version int
	f.tx.QueryRow("SELECT COUNT(*) FROM prototypes WHERE task_id=?", f.t.ID).Scan(&version)
	id, err := nextFreeID(f.tx, "prototype", "P-", "prototypes")
	if err != nil {
		return err
	}
	feedback := domReturnNote + strings.Join(r.DomIssues, "；") +
		"。请改成一个页面只有一个纵向滚动条（页面的滚动交给最外层，区块不要各自 overflow-y-auto），内容不要比屏幕宽，自己在 375 和 1280 宽度下检查后再交。"
	if _, err := f.tx.Exec(`INSERT INTO prototypes(id,task_id,version,run_id,html_artifact,notes_artifact,note,screenshots,state,feedback,created)
		VALUES(?,?,?,?,?,?,?,?,'rejected',?,?)`, id, f.t.ID, version+1, runID, r.PrototypeArtifact, r.NotesArtifact,
		truncate(firstNonEmpty(r.Summary, "原型做好了"), 90), encodeJSON(orEmpty(r.Screenshots)), truncate(feedback, 2000), f.now); err != nil {
		return err
	}
	if _, err := f.tx.Exec("UPDATE tasks SET state='ready', last_report=?, updated=? WHERE id=?", feedback, f.now, f.t.ID); err != nil {
		return err
	}
	if err := queueRun(f.tx, f.now, f.t.ID, "design", botID, 1); err != nil {
		return err
	}
	_, err = insertMessage(f.tx, f.now, "group:"+f.t.ProjectID, "pm", "dispatch", map[string]any{"to": botID, "taskId": f.t.ID, "title": f.t.Title,
		"note": truncate(feedback, 160), "criteria": len(f.t.Criteria), "rework": true})
	return err
}

// ReviewPrototype records PM's review of the task's prototype waiting for him. It changes nothing else:
// he still decides, and "按 PM 意见打回" sends these notes back as PM's (RejectTaskByPM).
func (s *Store) ReviewPrototype(taskID, verdict, summary string, notes []RejectNote) (*PrototypeReview, error) {
	if verdict != "pass" && verdict != "back" {
		return nil, fail(400, "INVALID", "verdict must be pass or back")
	}
	summary = strings.TrimSpace(summary)
	if summary == "" {
		return nil, fail(400, "INVALID", "一句话说清建议和主要原因")
	}
	t, err := s.Task(taskID)
	if err != nil {
		return nil, err
	}
	if t.State != "awaiting_approval" || t.PrototypeID == "" {
		return nil, fail(409, "STATE", "%s has no prototype waiting for him", taskID)
	}
	if verdict == "back" {
		if err := validateRejectNotes(t, notes); err != nil {
			return nil, err
		}
	} else {
		notes = nil
	}
	r := &PrototypeReview{Verdict: verdict, Summary: summary, Notes: notes, At: s.now()}
	err = s.write([]string{TopicTasks}, func(tx *sql.Tx) error {
		res, err := tx.Exec("UPDATE prototypes SET pm_review=? WHERE id=?", encodeJSON(r), t.PrototypeID)
		if err != nil {
			return err
		}
		if n, _ := res.RowsAffected(); n == 0 {
			// File-only demo prototypes have no row until something needs one.
			_, err = tx.Exec(`INSERT INTO prototypes(id,task_id,version,note,created,pm_review) VALUES(?,?,1,?,?,?)`, t.PrototypeID, taskID, t.Summary, s.now(), encodeJSON(r))
		}
		return err
	})
	if err != nil {
		return nil, err
	}
	if r.SentBack, err = s.gateAfterReview(t, r); err != nil {
		return nil, err
	}
	return r, nil
}

// RejectWithPMReview sends the prototype back with PM's recorded notes, on his click.
func (s *Store) RejectWithPMReview(taskID string) (*model.Task, error) {
	t, err := s.Task(taskID)
	if err != nil {
		return nil, err
	}
	p, err := s.Prototype(t.PrototypeID)
	if err != nil {
		return nil, err
	}
	if p.PMReview == nil || len(p.PMReview.Notes) == 0 {
		return nil, fail(409, "STATE", "PM 还没给这一版留意见")
	}
	return s.RejectTaskByPM(taskID, p.PMReview.Notes)
}
