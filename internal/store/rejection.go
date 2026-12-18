package store

import (
	"database/sql"
	"fmt"
	"path/filepath"
	"strings"
	"unicode/utf8"

	"cadora/internal/model"
)

// Annotated rejection (docs: next-iteration item 1). He sends a task back with every point at once, each
// tied to where it is (an acceptance criterion, a region of a screenshot or the prototype, a page) and
// tagged with what kind of problem it is. One batch instead of one point per round stops the work swinging
// back and forth; numbered points make the next round answer each of them; the kinds feed the weekly
// retrospective. A plain send-back (no notes) still works as before.

// Kinds of problem a rejection note can be.
const (
	RejectVisual      = "visual"
	RejectRequirement = "requirement"
	RejectRegression  = "regression"
	RejectProcess     = "process"
	RejectOther       = "other"
)

// RejectCategoryNames are the kinds in words, for briefs, chat and the retrospective.
var RejectCategoryNames = map[string]string{
	RejectVisual:      "视觉",
	RejectRequirement: "需求理解",
	RejectRegression:  "回归",
	RejectProcess:     "流程",
	RejectOther:       "其他",
}

// What a rejection note can point at.
const (
	AnchorCriterion  = "criterion"  // Ref: a criterion id of the task (C2)
	AnchorScreenshot = "screenshot" // Ref: an artifact id (acceptance or evidence screenshot)
	AnchorPrototype  = "prototype"  // Ref: a page or state of the prototype under review, in words or a path
	AnchorPage       = "page"       // Ref: a page of the product, e.g. /settings
)

// Limits on one rejection.
const (
	MaxRejectNotes    = 20
	MaxRejectNoteText = 500
	MaxRejectImages   = 8
)

// RejectRegion is a rectangle on the anchored image, as fractions of its width and height.
type RejectRegion struct {
	X float64 `json:"x"`
	Y float64 `json:"y"`
	W float64 `json:"w"`
	H float64 `json:"h"`
}

type RejectAnchor struct {
	Kind   string        `json:"kind"`
	Ref    string        `json:"ref"`
	Region *RejectRegion `json:"region,omitempty"`
}

// RejectNote is one point of a rejection.
type RejectNote struct {
	Category string        `json:"category"`
	Anchor   *RejectAnchor `json:"anchor,omitempty"`
	Text     string        `json:"text"`
	Images   []string      `json:"images,omitempty"`
}

// RejectTask sends a task back with his notes: a dev task he is reviewing (verifying, awaiting merge or
// parked) goes back to development, a prototype waiting for him goes back to design. Notes that do not
// point at an existing criterion become criteria of their own, so the next verification checks each.
func (s *Store) RejectTask(taskID, user string, notes []RejectNote) (*model.Task, error) {
	return s.rejectTask(taskID, user, false, notes)
}

// RejectTaskByPM sends a task back with notes PM wrote, after he agreed to send it back. It works like his
// own rejection for the bot (numbered notes, criteria), but it is PM's catch, not his: it does not count
// as a send-back by him in the retrospective, and it does not revoke a trusted category.
func (s *Store) RejectTaskByPM(taskID string, notes []RejectNote) (*model.Task, error) {
	return s.rejectTask(taskID, RejectByPM, true, notes)
}

// RejectByPM is who a rejection PM made on his behalf is recorded as.
const RejectByPM = "pm"

func (s *Store) rejectTask(taskID, user string, pm bool, notes []RejectNote) (*model.Task, error) {
	t, err := s.Task(taskID)
	if err != nil {
		return nil, err
	}
	if err := validateRejectNotes(t, notes); err != nil {
		return nil, err
	}
	var images []string
	for _, n := range notes {
		images = append(images, n.Images...)
	}
	extra := func(tx *sql.Tx, now int64, cur *model.Task) error {
		return saveRejectNotes(tx, now, cur, firstNonEmpty(user, "user"), notes)
	}
	path := func(id string) string { return feedbackPath(s.db, id) }
	preamble := rejectPreamble
	if pm {
		preamble = rejectPreamblePM
	}
	if t.Kind == "design" || t.State == "awaiting_approval" {
		return s.prototypeFeedbackBy(taskID, renderRejectNotes(t, notes, "design", preamble, path), images, extra, pm)
	}
	by := "user"
	if pm {
		by = RejectByPM
	}
	return s.taskAction(taskID, "back", by, "", firstNonEmpty(user, "user"), actionOpt{report: renderRejectNotes(t, notes, "dev", preamble, path), images: images, extra: extra})
}

func validateRejectNotes(t *model.Task, notes []RejectNote) error {
	if len(notes) == 0 || len(notes) > MaxRejectNotes {
		return fail(400, "INVALID", "一次打回要有 1 到 %d 条意见", MaxRejectNotes)
	}
	images := 0
	for i := range notes {
		n := &notes[i]
		n.Text = strings.TrimSpace(n.Text)
		if n.Text == "" || utf8.RuneCountInString(n.Text) > MaxRejectNoteText {
			return fail(400, "INVALID", "第 %d 条意见要写 1 到 %d 个字", i+1, MaxRejectNoteText)
		}
		if n.Category == "" {
			n.Category = RejectOther
		}
		if _, ok := RejectCategoryNames[n.Category]; !ok {
			return fail(400, "INVALID", "第 %d 条意见的类型 %q 不认识", i+1, n.Category)
		}
		images += len(n.Images)
		if a := n.Anchor; a != nil {
			a.Ref = strings.TrimSpace(a.Ref)
			switch a.Kind {
			case AnchorCriterion:
				if criterionByID(t.Criteria, a.Ref) == nil {
					return fail(400, "INVALID", "第 %d 条意见指向的验收标准 %s 不在这个任务上", i+1, a.Ref)
				}
			case AnchorScreenshot, AnchorPrototype, AnchorPage:
				if a.Ref == "" && a.Kind != AnchorPrototype {
					return fail(400, "INVALID", "第 %d 条意见没说是哪张截图或哪个页面", i+1)
				}
			default:
				return fail(400, "INVALID", "第 %d 条意见的位置类型 %q 不认识", i+1, a.Kind)
			}
			if r := a.Region; r != nil && (r.X < 0 || r.Y < 0 || r.W <= 0 || r.H <= 0 || r.X+r.W > 1.0001 || r.Y+r.H > 1.0001) {
				return fail(400, "INVALID", "第 %d 条意见圈的区域超出了图片", i+1)
			}
		}
	}
	if images > MaxRejectImages {
		return fail(400, "INVALID", "一次打回最多附 %d 张图", MaxRejectImages)
	}
	return nil
}

func criterionByID(cs []model.Criterion, id string) *model.Criterion {
	for i := range cs {
		if strings.EqualFold(cs[i].ID, id) {
			return &cs[i]
		}
	}
	return nil
}

// rejectPreamble starts every report rendered from his notes, rejectPreamblePM from notes PM wrote after
// he agreed (the retrospective tells them apart by it).
const (
	rejectPreamble   = "他看过"
	rejectPreamblePM = "PM 看过"
)

// renderRejectNotes is the report the next round starts from: every point numbered, where it is, what kind
// it is, and how to answer. Images are referred to by the path the run gets them at (feedback/<id><ext>).
func renderRejectNotes(t *model.Task, notes []RejectNote, kind, preamble string, path func(id string) string) string {
	var b strings.Builder
	what := "这次改动"
	if kind == "design" {
		what = "这版原型"
	}
	fmt.Fprintf(&b, preamble+"%s后打回了，一共 %d 条意见，是一次给全的。下一版要逐条处理，不要只改其中几条；交付说明里按编号逐条写「第 n 条：已改，怎么改的」或「第 n 条：没改，原因」。\n", what, len(notes))
	for i, n := range notes {
		fmt.Fprintf(&b, "\n%d.【%s】", i+1, RejectCategoryNames[n.Category])
		if a := n.Anchor; a != nil {
			b.WriteString(anchorWords(t, a, path))
		}
		b.WriteString(n.Text)
		for _, id := range n.Images {
			fmt.Fprintf(&b, "（附图 {{file:%s}}）", path(id))
		}
	}
	b.WriteString("\n")
	return b.String()
}

func anchorWords(t *model.Task, a *RejectAnchor, path func(id string) string) string {
	var w string
	switch a.Kind {
	case AnchorCriterion:
		w = "针对验收标准 " + a.Ref
		if c := criterionByID(t.Criteria, a.Ref); c != nil {
			w += "「" + truncate(c.Text, 60) + "」"
		}
	case AnchorScreenshot:
		w = "截图 {{file:" + path(a.Ref) + "}} 上"
	case AnchorPrototype:
		w = "原型"
		if a.Ref != "" {
			w += "「" + a.Ref + "」"
		}
		w += "上"
	case AnchorPage:
		w = "页面 " + a.Ref + " 上"
	}
	if r := a.Region; r != nil {
		w += fmt.Sprintf("（圈出的区域：横向 %d%%–%d%%，纵向 %d%%–%d%%）", pct(r.X), pct(r.X+r.W), pct(r.Y), pct(r.Y+r.H))
	}
	return w + "："
}

func pct(f float64) int { return int(f*100 + 0.5) }

// saveRejectNotes records the notes as one batch and turns the ones that point at no criterion into
// criteria (R<batch round>.<n>), so verification checks them; a note on a criterion reopens that criterion.
func saveRejectNotes(tx *sql.Tx, now int64, t *model.Task, by string, notes []RejectNote) error {
	var round int
	tx.QueryRow("SELECT COUNT(DISTINCT batch) FROM rejection_notes WHERE task_id=?", t.ID).Scan(&round)
	round++
	criteria := append([]model.Criterion(nil), t.Criteria...)
	var batch int64
	for i, n := range notes {
		kind, ref, region, crit := "", "", "", ""
		if a := n.Anchor; a != nil {
			kind, ref = a.Kind, a.Ref
			if a.Region != nil {
				region = encodeJSON(a.Region)
			}
		}
		if kind == AnchorCriterion {
			c := criterionByID(criteria, ref)
			c.Status = ""
			if n.Category == RejectRegression {
				c.Keep = true // he caught it breaking once: from now on a test guards it
			}
			crit = c.ID
		} else {
			crit = fmt.Sprintf("R%d.%d", round, i+1)
			text := fmt.Sprintf("（第 %d 次打回·%s）%s", round, RejectCategoryNames[n.Category], n.Text)
			criteria = append(criteria, model.Criterion{ID: crit, Text: text, Source: "rejection", Keep: n.Category == RejectRegression})
		}
		res, err := tx.Exec(`INSERT INTO rejection_notes(task_id,project_id,batch,pos,category,anchor_kind,anchor_ref,region,text,images,criterion,by,created)
			VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, t.ID, t.ProjectID, batch, i+1, n.Category, kind, ref, region, n.Text, encodeJSON(orEmpty(n.Images)), crit, by, now)
		if err != nil {
			return err
		}
		if i == 0 {
			batch, _ = res.LastInsertId()
			if _, err := tx.Exec("UPDATE rejection_notes SET batch=? WHERE id=?", batch, batch); err != nil {
				return err
			}
		}
	}
	_, err := tx.Exec("UPDATE tasks SET criteria=? WHERE id=?", encodeJSON(criteria), t.ID)
	return err
}

// rejectionFiles are the images and screenshots of the task's latest rejection, for the next runs to open
// at feedback/<id><ext>. Design runs already get the note images as prototype feedback images
// (withImages false): then only the screenshots the notes point at are added.
func rejectionFiles(tx *sql.Tx, taskID string, withImages bool) []RunFile {
	rows, err := tx.Query(`SELECT anchor_kind, anchor_ref, images FROM rejection_notes
		WHERE task_id=? AND batch=(SELECT MAX(batch) FROM rejection_notes WHERE task_id=?) ORDER BY pos`, taskID, taskID)
	if err != nil {
		return nil
	}
	var ids []string
	for rows.Next() {
		var kind, ref, raw string
		if rows.Scan(&kind, &ref, &raw) != nil {
			continue
		}
		if kind == AnchorScreenshot {
			ids = append(ids, ref)
		}
		if withImages {
			var imgs []string
			decodeJSON(raw, &imgs)
			ids = append(ids, imgs...)
		}
	}
	rows.Close()
	var files []RunFile
	seen := map[string]bool{}
	for _, id := range ids {
		if seen[id] {
			continue
		}
		seen[id] = true
		files = append(files, RunFile{ArtifactID: id, Path: feedbackPath(tx, id), InputImage: true})
	}
	return files
}

// feedbackPath is where a run finds an image or screenshot of a rejection: feedback/<id><ext>, the same
// place prototype feedback images go, with the extension of the image or artifact (png when unknown).
func feedbackPath(q interface {
	QueryRow(string, ...any) *sql.Row
}, id string) string {
	ext := ".png"
	var mime, name string
	if q.QueryRow("SELECT mime FROM images WHERE id=?", id).Scan(&mime) == nil && imageTypes[mime] != "" {
		ext = imageTypes[mime]
	} else if q.QueryRow("SELECT name FROM artifacts WHERE id=?", id).Scan(&name) == nil && filepath.Ext(name) != "" {
		ext = strings.ToLower(filepath.Ext(name))
	}
	return "feedback/" + id + ext
}

// rejectionCounts is how many of his rejection notes in [since, until) were of each kind.
func rejectionCounts(tx *sql.Tx, projectID string, since, until int64) (map[string]int, error) {
	rows, err := tx.Query("SELECT category, COUNT(*) FROM rejection_notes WHERE project_id=? AND created>=? AND created<? AND by<>? GROUP BY category", projectID, since, until, RejectByPM)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var c string
		var n int
		if err := rows.Scan(&c, &n); err != nil {
			return nil, err
		}
		out[c] = n
	}
	return out, rows.Err()
}

// Rejection is one send-back with notes, as he made it, for the task page.
type Rejection struct {
	Round int                `json:"round"` // 1 for his first rejection of the task with notes
	By    string             `json:"by"`
	At    int64              `json:"at"`
	Notes []RejectionNoteOut `json:"notes"`
}

// RejectionNoteOut is a stored note: what he wrote and where, and the criterion it became or points at.
type RejectionNoteOut struct {
	No        int           `json:"no"`
	Category  string        `json:"category"`
	Anchor    *RejectAnchor `json:"anchor,omitempty"`
	Text      string        `json:"text"`
	Images    []string      `json:"images"`
	Criterion string        `json:"criterion"`
}

// Rejections lists the task's rejections with notes, oldest first.
func (s *Store) Rejections(taskID string) ([]Rejection, error) {
	rows, err := s.db.Query(`SELECT batch, pos, category, anchor_kind, anchor_ref, region, text, images, criterion, by, created
		FROM rejection_notes WHERE task_id=? ORDER BY batch, pos`, taskID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []Rejection{}
	var last int64 = -1
	for rows.Next() {
		var batch, at int64
		var n RejectionNoteOut
		var kind, ref, region, images, by string
		if err := rows.Scan(&batch, &n.No, &n.Category, &kind, &ref, &region, &n.Text, &images, &n.Criterion, &by, &at); err != nil {
			return nil, err
		}
		if kind != "" {
			n.Anchor = &RejectAnchor{Kind: kind, Ref: ref}
			if region != "" {
				n.Anchor.Region = &RejectRegion{}
				decodeJSON(region, n.Anchor.Region)
			}
		}
		n.Images = []string{}
		decodeJSON(images, &n.Images)
		if batch != last {
			out = append(out, Rejection{Round: len(out) + 1, By: by, At: at})
			last = batch
		}
		out[len(out)-1].Notes = append(out[len(out)-1].Notes, n)
	}
	return out, rows.Err()
}
