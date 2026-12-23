package store

import (
	"strings"

	"cadora/internal/model"
)

// HandBackToDev is PM handing a task back to its dev bot with what to change: a verification that failed or
// could not run because of the task's own work (an element the script cannot find, a mock scenario that was
// never built), a merge that keeps failing, or a change PM wants before merging. Unlike a retry, which reruns
// the step that stopped (verify, merge), the next run is development, and PM's note is its report. It is a
// hand-off in the flow, not a quality rejection, so it does not wait for the person (send_back does).
func (s *Store) HandBackToDev(id, note string) (*model.Task, error) {
	note = strings.TrimSpace(note)
	if note == "" {
		return nil, fail(400, "INVALID", "交回开发要写清开发 bot 这次要改什么")
	}
	t, err := s.Task(id)
	if err != nil {
		return nil, err
	}
	if t.Kind == "design" || t.State == "awaiting_approval" {
		return nil, fail(409, "STATE", "%s 是原型，要改请用 send_back 打回", id)
	}
	report := "PM 交回开发：\n" + note
	if prev := strings.TrimSpace(t.LastReport); prev != "" {
		report += "\n\n上一次的情况：\n" + prev
	}
	return s.taskAction(id, "back", RejectByPM, "", "pm", actionOpt{report: truncate(report, 4000), handBack: truncate(firstLineOf(note), 120)})
}
