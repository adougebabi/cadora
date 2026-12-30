package pm

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"

	"cadora/internal/model"
	"cadora/internal/provider"
)

// PM's eyes: prototype screenshots and the person's images go to the model as pictures, so PM can review
// a design against the mockups itself instead of relaying a card. Tool results are text only (OpenAI-
// compatible APIs take no images there), so the pictures follow as one user-role message after the step.

// Look limits: pictures per step and the largest picture sent.
const (
	MaxLookImages = 8
	maxLookBytes  = 4 << 20
)

type lookImage struct {
	label string
	url   string // data URL
}

// look queues a picture for the model; false when the step is full or the picture is unusable.
func (t *tools) look(label, mime string, data []byte) bool {
	if len(t.pending) >= MaxLookImages || len(data) == 0 || len(data) > maxLookBytes || !strings.HasPrefix(mime, "image/") {
		return false
	}
	t.pending = append(t.pending, lookImage{label: label, url: "data:" + mime + ";base64," + base64.StdEncoding.EncodeToString(data)})
	return true
}

// takeLooks is the user-role message carrying this step's pictures (nil when there are none).
func (t *tools) takeLooks() *provider.Message {
	if len(t.pending) == 0 {
		return nil
	}
	var b strings.Builder
	b.WriteString("（系统附上刚才工具取回的图片，不是他发的消息。按顺序：")
	urls := make([]string, len(t.pending))
	for i, p := range t.pending {
		fmt.Fprintf(&b, "%d. %s；", i+1, p.label)
		urls[i] = p.url
	}
	b.WriteString("）")
	t.pending = nil
	return &provider.Message{Role: "user", Content: b.String(), Images: urls}
}

// viewPrototype shows a design task's prototype (a version, or the newest) with the reference images.
func (t *tools) viewPrototype(args string) (string, string) {
	fail := func(err error) (string, string) { return jsonText(map[string]string{"error": err.Error()}), "" }
	var in struct {
		TaskID   string `json:"task_id"`
		Version  int
		Viewport int
		Refs     *bool
	}
	json.Unmarshal([]byte(args), &in)
	task, err := t.ownTask(strings.TrimSpace(in.TaskID))
	if err != nil {
		return fail(err)
	}
	design := t.designTaskOf(task)
	if design == nil {
		return fail(fmt.Errorf("%s 没有原型（它不是设计任务，也不在等某个设计任务）", task.ID))
	}
	ids, err := t.st.TaskPrototypeIDs(design.ID)
	if err != nil {
		return fail(err)
	}
	if len(ids) == 0 {
		return fail(fmt.Errorf("%s 还没交过原型", design.ID))
	}
	pick := ids[len(ids)-1]
	if in.Version > 0 && in.Version <= len(ids) {
		pick = ids[in.Version-1]
	}
	p, err := t.st.Prototype(pick)
	if err != nil {
		return fail(err)
	}
	type shot struct {
		Name     string
		Viewport int
		Path     string `json:",omitempty"`
		Shown    bool
	}
	var shots []shot
	shown := 0
	for _, s := range p.Screenshots {
		x := shot{Name: s.Name, Viewport: s.Viewport, Path: s.Path}
		if t.vision && (in.Viewport == 0 || in.Viewport == s.Viewport) && s.ArtifactID != "" {
			if ct, data, err := t.st.ArtifactData(s.ArtifactID); err == nil {
				x.Shown = t.look(fmt.Sprintf("%s 第 %d 版原型「%s」%dpx 宽", design.ID, p.Version, s.Name, s.Viewport), ct, data)
				if x.Shown {
					shown++
				}
			}
		}
		shots = append(shots, x)
	}
	refs := t.st.TaskRefImages(design.ID)
	refsShown := 0
	if t.vision && (in.Refs == nil || *in.Refs) {
		for i, id := range refs {
			if mime, data, err := t.st.ImageData(id); err == nil && t.look(fmt.Sprintf("他给的参考图 %d（%s）", i+1, id), mime, data) {
				refsShown++
			}
		}
	}
	out := map[string]any{
		"task": design.ID, "title": design.Title, "taskState": design.State,
		"version": p.Version, "versions": len(ids), "state": p.State,
		"note": p.Note, "feedback": p.Feedback, "notes": truncate(p.Notes, 3000),
		"siteUrl": p.SiteURL, "screenshots": shots, "refImages": refs,
	}
	switch {
	case !t.vision:
		out["vision"] = "当前模型看不了图：只能根据设计说明回答，并告诉他需要在设置里给 PM 换一个能看图的模型"
	case shown == 0:
		out["vision"] = "这一版没有可看的截图（或图太大），只能根据设计说明回答"
	default:
		out["vision"] = fmt.Sprintf("截图 %d 张、参考图 %d 张紧跟在后面。逐处对照参考图和他说过的要求，说清哪里对上了、哪里没有、哪里要补", shown, refsShown)
	}
	return jsonText(out), ""
}

// designTaskOf is the task itself when it is a design task, or the design task it waits for.
func (t *tools) designTaskOf(task *model.Task) *model.Task {
	if task.Kind == "design" {
		return task
	}
	for _, d := range task.Deps {
		if dt, err := t.ownTask(d); err == nil && dt.Kind == "design" {
			return dt
		}
	}
	return nil
}

// viewImages shows images the person sent earlier (by id), which PM otherwise sees only as a note.
func (t *tools) viewImages(args string) (string, string) {
	var in struct{ IDs []string }
	json.Unmarshal([]byte(args), &in)
	if !t.vision {
		return jsonText(map[string]string{"error": "当前模型看不了图，请他在设置里给 PM 换一个能看图的模型"}), ""
	}
	if err := t.st.ProjectImages(t.projectID, in.IDs); err != nil {
		return jsonText(map[string]string{"error": err.Error()}), ""
	}
	var shown, missing []string
	for _, id := range in.IDs {
		if mime, data, err := t.st.ImageData(id); err == nil && t.look("他发的图 "+id, mime, data) {
			shown = append(shown, id)
		} else {
			missing = append(missing, id)
		}
	}
	return jsonText(map[string]any{"shown": shown, "missing": missing}), ""
}

// viewEvidence shows a dev task's latest verification: each criterion's verdict, its screenshots as
// pictures and its text evidence, so PM can sign the merge from what it saw (store/merge_signoff.go).
func (t *tools) viewEvidence(args string) (string, string) {
	fail := func(err error) (string, string) { return jsonText(map[string]string{"error": err.Error()}), "" }
	var in struct {
		TaskID string `json:"task_id"`
	}
	json.Unmarshal([]byte(args), &in)
	task, err := t.st.Task(strings.ToUpper(strings.TrimSpace(in.TaskID)))
	if err != nil || task.ProjectID != t.projectID {
		return fail(fmt.Errorf("没有任务 %s", in.TaskID))
	}
	type crit struct{ ID, Text, Status, Proof string }
	var crits []crit
	for _, c := range task.Criteria {
		crits = append(crits, crit{c.ID, c.Text, c.Status, c.Proof})
	}
	shown := 0
	var labels []string
	for _, e := range t.st.TaskEvidence(task.ID) {
		labels = append(labels, e.Label)
		if t.vision {
			if ct, data, err := t.st.ArtifactData(e.ArtifactID); err == nil && t.look(task.ID+" 验收截图「"+e.Label+"」", ct, data) {
				shown++
			}
		}
	}
	out := map[string]any{"task": task.ID, "title": task.Title, "state": task.State, "summary": task.Summary, "criteria": crits, "screenshots": labels}
	texts := t.st.TaskEvidenceText(task.ID)
	if len(texts) > 0 {
		out["files"] = texts
		out["filesNote"] = "验收 bot 留下的请求、返回和命令输出（文件名以标准编号开头）。逐条看：它真的证明了这条标准吗？对不上、或者只证明了没报错，就打回"
	}
	switch {
	case shown == 0 && len(texts) > 0:
		out["vision"] = "没有可看的截图，看 files 里的文字证据；涉及界面的标准没有截图就不要签字"
	case !t.vision:
		out["vision"] = "当前模型看不了图：只能根据标准的结论判断，拿不准就不要签字"
	case shown == 0:
		out["vision"] = "这次验收没有截图，只能根据标准的结论判断"
	default:
		out["vision"] = fmt.Sprintf("%d 张截图紧跟在后面，逐条对照验收标准和他说过的要求", shown)
	}
	return jsonText(out), ""
}
