package api

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"cadora/internal/model"
	"cadora/internal/store"
)

type automationResponse struct {
	ID           string                    `json:"id"`
	Name         string                    `json:"name"`
	Kind         string                    `json:"kind"`
	Source       string                    `json:"source"`
	Schedule     *model.AutomationSchedule `json:"schedule"`
	ScheduleText string                    `json:"scheduleText"`
	Prompt       string                    `json:"prompt"`
	Target       string                    `json:"target"`
	Enabled      bool                      `json:"enabled"`
	Toggleable   bool                      `json:"toggleable"`
	Editable     bool                      `json:"editable"`
	Deletable    bool                      `json:"deletable"`
	LastRunAt    *int64                    `json:"lastRunAt"`
	LastStatus   *string                   `json:"lastStatus"`
	LastError    string                    `json:"lastError"`
	NextRunAt    *int64                    `json:"nextRunAt"`
	NextRunText  string                    `json:"nextRunText"`
	CreatedBy    string                    `json:"createdBy"`
	CreatedAt    *int64                    `json:"createdAt"`
}

type automationRunResponse struct {
	ID        string `json:"id"`
	DueAt     *int64 `json:"dueAt"`
	Started   *int64 `json:"started"`
	Ended     *int64 `json:"ended"`
	State     string `json:"state"`
	Error     string `json:"error"`
	MessageID string `json:"messageId"`
}

func automationTime(at int64) *int64 {
	if at <= 0 {
		return nil
	}
	return &at
}

func (s *Server) automationView(a model.Automation) (automationResponse, error) {
	var schedule *model.AutomationSchedule
	last, next := a.LastRunAt, a.NextRunAt
	if a.Kind == model.AutomationRetroWeekly {
		var err error
		last, next, err = s.Store.WeeklyAutomationTimes(a)
		if err != nil {
			return automationResponse{}, err
		}
	} else {
		schedule = &a.Schedule
	}
	out := automationResponse{
		ID: a.ID, Name: a.Name, Kind: a.Kind, Source: a.Source, Schedule: schedule,
		ScheduleText: a.ScheduleText(), Prompt: a.Prompt, Target: a.Target, Enabled: a.Enabled,
		Toggleable: true, Editable: a.BuiltinKey != model.AutomationRetroWeekly, Deletable: a.BuiltinKey == "",
		LastRunAt: automationTime(last), LastError: a.LastError, NextRunAt: automationTime(next),
		CreatedBy: a.CreatedBy, CreatedAt: automationTime(a.CreatedAt),
	}
	if a.LastStatus != "" {
		out.LastStatus = &a.LastStatus
	}
	if !a.Enabled {
		out.NextRunText = "已停用"
	}
	return out, nil
}

func (s *Server) automationRoutes(a func(string, handler)) {
	const collection = "/api/v1/projects/{p}/automations"
	const item = collection + "/{id}"
	a("GET "+collection, s.listAutomations)
	a("POST "+collection, s.createAutomation)
	a("PATCH "+item, s.updateAutomation)
	a("DELETE "+item, s.deleteAutomation)
	a("GET "+item+"/runs", s.automationRuns)
}

func (s *Server) listAutomations(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	projectID := r.PathValue("p")
	stored, err := s.Store.ListAutomations(projectID)
	if err != nil {
		return nil, err
	}
	system, err := s.Store.SystemAutomations(projectID)
	if err != nil {
		return nil, err
	}
	items := make([]automationResponse, 0, len(stored)+len(system))
	for _, a := range stored {
		item, err := s.automationView(a)
		if err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	for _, a := range system {
		items = append(items, automationResponse{
			ID: a.ID, Name: a.Name, Kind: "system", Source: "system", ScheduleText: a.ScheduleText,
			Target: a.Target, Enabled: true, LastRunAt: automationTime(a.LastRunAt),
			NextRunAt: automationTime(a.NextRunAt), NextRunText: a.NextRunText,
		})
	}
	return map[string][]automationResponse{"items": items}, nil
}

func invalidAutomation(message string) error {
	return &store.Error{Status: http.StatusBadRequest, Code: "INVALID", Message: message}
}

func decodeAutomation[T any](r *http.Request) (*T, error) {
	raw, err := readBody(r, 64<<10)
	if err != nil {
		var se *store.Error
		if errors.As(err, &se) && se.Status == http.StatusRequestEntityTooLarge {
			return nil, invalidAutomation("请求正文不能超过 64 KiB")
		}
		return nil, err
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil || fields == nil {
		return nil, invalidAutomation("请求正文必须是一个有效的 JSON 对象")
	}
	for name, value := range fields {
		if bytes.Equal(value, []byte("null")) {
			return nil, invalidAutomation("字段 " + name + " 不能为 null")
		}
	}
	var in T
	d := json.NewDecoder(bytes.NewReader(raw))
	d.DisallowUnknownFields()
	if err := d.Decode(&in); err != nil {
		var field *json.UnmarshalTypeError
		if errors.As(err, &field) {
			return nil, invalidAutomation("字段 " + field.Field + " 的值类型无效，应为 " + field.Type.String())
		}
		if field, ok := strings.CutPrefix(err.Error(), "json: unknown field "); ok {
			return nil, invalidAutomation("不支持字段 " + field)
		}
		return nil, invalidAutomation("请求字段格式无效")
	}
	return &in, nil
}

func (s *Server) createAutomation(_ http.ResponseWriter, r *http.Request, ses *store.Session) (any, error) {
	in, err := decodeAutomation[store.CreateAutomationInput](r)
	if err != nil {
		return nil, err
	}
	a, err := s.Store.CreateAutomation(r.PathValue("p"), *in, ses.User, "user", "")
	if err != nil {
		return nil, err
	}
	return s.automationView(*a)
}

func (s *Server) updateAutomation(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	id := r.PathValue("id")
	if strings.HasPrefix(id, "sys:") {
		return nil, invalidAutomation("这是系统巡检，保护派工和磁盘，不能在这里停用")
	}
	in, err := decodeAutomation[store.UpdateAutomationInput](r)
	if err != nil {
		return nil, err
	}
	a, err := s.Store.UpdateAutomation(r.PathValue("p"), id, *in)
	if err != nil {
		return nil, err
	}
	return s.automationView(*a)
}

func (s *Server) deleteAutomation(w http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	id := r.PathValue("id")
	if strings.HasPrefix(id, "sys:") {
		return nil, invalidAutomation("这是系统巡检，保护派工和磁盘，不能在这里删除")
	}
	if err := s.Store.DeleteAutomation(r.PathValue("p"), id); err != nil {
		return nil, err
	}
	w.WriteHeader(http.StatusNoContent)
	return nil, nil
}

func (s *Server) automationRuns(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	projectID, id := r.PathValue("p"), r.PathValue("id")
	if strings.HasPrefix(id, "sys:") {
		items, err := s.Store.SystemAutomations(projectID)
		if err != nil {
			return nil, err
		}
		for _, a := range items {
			if a.ID == id {
				return []automationRunResponse{}, nil
			}
		}
	}
	if _, err := s.Store.GetAutomation(projectID, id); err != nil {
		return nil, err
	}
	runs, err := s.Store.AutomationRuns(id, 20)
	if err != nil {
		return nil, err
	}
	out := make([]automationRunResponse, 0, len(runs))
	for _, run := range runs {
		out = append(out, automationRunResponse{
			ID: run.ID, DueAt: automationTime(run.DueAt), Started: automationTime(run.Started), Ended: automationTime(run.Ended),
			State: run.State, Error: run.Error, MessageID: run.MessageID,
		})
	}
	return out, nil
}
