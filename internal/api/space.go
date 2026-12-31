package api

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"cadora/internal/brand"
	"cadora/internal/engine"
	"cadora/internal/model"
	"cadora/internal/pricing"
	"cadora/internal/store"
)

// Space node protocol (design §5). Spaces authenticate with a bearer token from `space join`.

type spaceHandler func(w http.ResponseWriter, r *http.Request, spaceID string) (any, error)

func (s *Server) spaceAuth(fn spaceHandler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		token, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer ")
		if !ok {
			writeErr(w, &store.Error{Status: 401, Code: "UNAUTHORIZED", Message: "send the space token as a bearer token"})
			return
		}
		operation := "space.auth"
		if r.URL.Path == "/space/v1/next" {
			operation = "/next.auth"
		}
		id, err := s.Store.SpaceByTokenContext(r.Context(), strings.TrimSpace(token), operation)
		if err != nil {
			s.noteNext(r, nil, err)
			writeErr(w, err)
			return
		}
		out, err := fn(w, r, id)
		s.noteNext(r, out, err)
		if err == errWritten {
			return
		}
		if err != nil {
			writeErr(w, err)
			return
		}
		if out == nil {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		writeJSON(w, http.StatusOK, out)
	})
}

// noteNext records how a call to the dispatch endpoint ended, for PM's diagnosis: 5xx with the real
// error (the response itself only says "internal error"), and whether it handed out a run.
func (s *Server) noteNext(r *http.Request, out any, err error) {
	if r.URL.Path != "/space/v1/next" || r.Context().Err() != nil {
		return
	}
	status := http.StatusOK
	if err != nil {
		status = http.StatusInternalServerError
		var se *store.Error
		if errors.As(err, &se) {
			status = se.Status
		}
	}
	spec, _ := out.(*store.RunSpec)
	s.Store.NoteNext(status, err, spec != nil)
}

// errWritten tells spaceAuth the handler already wrote the response (file downloads).
var errWritten = errors.New("response written")

// NextPoll is how long /space/v1/next waits for work before answering 204.
var NextPoll = 25 * time.Second

func (s *Server) spaceRoutes(mux *http.ServeMux) {
	mux.HandleFunc("POST /space/v1/join", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Invite   string         `json:"invite"`
			Name     string         `json:"name"`
			Slots    int            `json:"slots"`
			Labels   []string       `json:"labels"`
			Detected store.Detected `json:"detected"`
		}
		if err := decode(r, &in, 64<<10); err != nil {
			writeErr(w, err)
			return
		}
		id, token, err := s.Store.JoinSpace(in.Invite, in.Name, in.Slots, in.Labels, in.Detected)
		if err != nil {
			writeErr(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]string{"spaceId": id, "token": token})
	})
	mux.Handle("POST /space/v1/hello", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var in struct {
			Version       string               `json:"version"`
			Detected      json.RawMessage      `json:"detected"`
			Running       []string             `json:"running"`
			Work          []string             `json:"work"`  // worktree directories the space keeps
			Reuse         map[string]string    `json:"reuse"` // accepted from older spaces
			CleanupResult *store.CleanupResult `json:"cleanupResult"`
			ProcessTasks  []string             `json:"processTasks"`
			BranchTasks   []string             `json:"branchTasks"`
		}
		if err := decode(r, &in, 256<<10); err != nil {
			return nil, err
		}
		detected, capabilityErr := decodeSpaceDetected(in.Detected)
		if capabilityErr != nil {
			log.Printf("space %s reported invalid capabilities: %v; treating it as outdated", id, capabilityErr)
		}
		reply, err := s.Store.Hello(id, in.Version, detected, in.Running)
		if err != nil {
			return reply, err
		}
		reply.ProcessStates, err = s.Store.TerminalProcessTasks(id, in.ProcessTasks)
		if err != nil {
			return reply, err
		}
		reply.Update = s.spaceUpdate(in.Version, detected)
		reply.Cleanup, err = s.Store.PendingCleanup(id, in.Work, in.BranchTasks)
		if err == nil && detected.Resources != nil && in.Work != nil {
			reply.CleanupID = s.cleanupHeartbeat(id, in.CleanupResult)
		}
		return reply, err
	}))
	mux.Handle("POST /space/v1/cleanup/plan", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var in store.PatrolInventory
		if err := decode(r, &in, 256<<10); err != nil {
			return nil, err
		}
		return s.Store.PlanPatrol(id, in)
	}))
	mux.Handle("POST /space/v1/cleanup/report", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var in map[string]store.CleanupTotals
		if err := decode(r, &in, 1<<20); err != nil {
			return nil, err
		}
		return nil, s.Store.ReportPatrol(id, in)
	}))
	mux.Handle("POST /space/v1/hotfix", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var in store.Hotfix
		if err := decode(r, &in, 64<<10); err != nil {
			return nil, err
		}
		return s.Store.Hotfix(id, in)
	}))
	mux.Handle("POST /space/v1/probe", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var in store.ProbeResult
		if err := decode(r, &in, 64<<10); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, s.Store.ReportProbe(id, in)
	}))
	mux.Handle("POST /space/v1/targets", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var in map[string]string // project → the head of its target branch
		if err := decode(r, &in, 64<<10); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, s.Store.ReportTargetHeads(id, in)
	}))
	mux.Handle("POST /space/v1/projects/{p}/checks", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var in struct {
			Items    []store.CheckItem `json:"items"`
			Branches []string          `json:"branches"` // the repository's branches (newer spaces)
			Facts    *store.RepoFacts  `json:"facts"`    // what the space saw in the repository (newer spaces)
		}
		if err := decode(r, &in, store.RepositoryPathsMaxBytes+store.CheckExecutablesMaxBytes+(256<<10)); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, s.Store.SaveCheck(id, r.PathValue("p"), in.Items, in.Branches, in.Facts)
	}))
	mux.Handle("POST /space/v1/projects/{p}/site-audit", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var in store.SiteAuditReport
		if err := decode(r, &in, 1<<20); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, s.Store.SaveSiteAudit(id, r.PathValue("p"), in)
	}))
	mux.Handle("POST /space/v1/projects/{p}/usecases", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var in store.UsecaseReport
		if err := decode(r, &in, 1<<20); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, s.Store.SaveUsecases(id, r.PathValue("p"), in)
	}))
	mux.Handle("POST /space/v1/projects/{p}/knowledge", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var in struct {
			SHA       string            `json:"sha"`
			Files     map[string]string `json:"files"`
			Unchanged bool              `json:"unchanged"`
			// Recipe is the target branch's verification recipe ("" = none); older spaces leave it out.
			Recipe *string `json:"recipe"`
		}
		if err := decode(r, &in, 2<<20); err != nil {
			return nil, err
		}
		if err := s.Store.SaveKnowledge(id, r.PathValue("p"), in.SHA, in.Files, in.Unchanged); err != nil {
			return nil, err
		}
		if in.Recipe != nil {
			if err := s.Store.SaveRecipe(id, r.PathValue("p"), *in.Recipe); err != nil {
				return nil, err
			}
		}
		return map[string]bool{"ok": true}, nil
	}))
	mux.Handle("POST /space/v1/next", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		ctx, cancel := context.WithTimeout(r.Context(), NextPoll)
		defer cancel()
		tick := time.NewTicker(time.Second)
		defer tick.Stop()
		for {
			// Wake one idle worker promptly. A fully occupied node still gets
			// the request on its normal heartbeat.
			if v, ok := s.manualCleanup.Load(id); ok && v.(*cleanupRequest).notified.CompareAndSwap(false, true) {
				s.Store.RecordNext(id, nil)
				return map[string]bool{"reportNow": true}, nil
			}
			wait := s.wakeWait()
			spec, err := s.Store.NextRunContext(r.Context(), id)
			if err != nil || spec != nil {
				if r.Context().Err() == nil {
					s.Store.RecordNext(id, err)
				} else {
					s.Store.NoteNextPoll(id, "client_canceled")
				}
				return spec, err
			}
			select {
			case <-ctx.Done():
				if r.Context().Err() == nil {
					s.Store.RecordNext(id, nil) // the long poll ended normally (204)
					s.Store.NoteNextPoll(id, "empty")
				} else {
					s.Store.NoteNextPoll(id, "client_canceled")
				}
				return nil, nil
			case <-wait:
			case <-tick.C:
			}
		}
	}))
	mux.Handle("POST /space/v1/runs/{id}/events", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var evs []store.RunEvent
		if err := decode(r, &evs, 4<<20); err != nil {
			return nil, err
		}
		cancel, steer, err := s.Store.RunEventsSteer(id, r.PathValue("id"), evs)
		return map[string]any{"cancel": cancel, "steer": steer}, err
	}))
	mux.Handle("PUT /space/v1/runs/{id}/artifacts/{name}", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		data, err := readBody(r, store.MaxArtifactBytes)
		if err != nil {
			return nil, err
		}
		aid, err := s.Store.AddArtifact(id, r.PathValue("id"), r.PathValue("name"), data)
		if err != nil {
			return nil, err
		}
		return map[string]string{"id": aid}, nil
	}))
	mux.Handle("GET /space/v1/artifacts/{id}", s.spaceAuth(func(w http.ResponseWriter, r *http.Request, _ string) (any, error) {
		id := r.PathValue("id")
		path, ctype, err := s.Store.Artifact(id)
		if err != nil {
			// A run file can also be one of the person's chat images (a task's reference images).
			ipath, img, ierr := s.Store.ImageFile(id)
			if ierr != nil {
				return nil, err
			}
			path, ctype = ipath, img.Mime
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return nil, &store.Error{Status: 404, Code: "NOT_FOUND", Message: "artifact file is missing"}
		}
		w.Header().Set("Content-Type", ctype)
		w.Write(data)
		return nil, errWritten
	}))
	mux.Handle("POST /space/v1/runs/{id}/result", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var res store.RunResult
		// Plan drafts travel as bytes so malformed plan.json can reach the system validator.
		if err := decode(r, &res, (64<<10)+((store.MaxPlanDraftBytes+3)/3)*4); err != nil {
			return nil, err
		}
		err := s.Store.FinishRun(id, r.PathValue("id"), res)
		if err == nil {
			s.wakeSpaces()
		}
		return ok(err)
	}))
}

// webSpaceRoutes are the person-facing endpoints added in M1.
func (s *Server) webSpaceRoutes(a func(string, handler)) {
	a("POST /api/v1/spaces/invites", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		code, err := s.Store.CreateInvite()
		if err != nil {
			return nil, err
		}
		origin := s.origin(r)
		return map[string]string{"code": code,
			"command": "curl -fsSL " + origin + "/install.sh | sh -s -- space --invite " + code + " --name <这台机器的名字>",
			"manual":  brand.Binary + " space join " + origin + " --invite " + code + " --name <这台机器的名字>"}, nil
	})
	a("POST /api/v1/projects", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in struct {
			ID           string   `json:"id"`
			Name         string   `json:"name"`
			Repo         string   `json:"repo"`
			TargetBranch string   `json:"targetBranch"`
			MergeMode    string   `json:"mergeMode"` // pr (default) or direct
			Spaces       []string `json:"spaces"`    // spaces that work on it
		}
		if err := decode(r, &in, 8<<10); err != nil {
			return nil, err
		}
		if in.MergeMode != "" && in.MergeMode != "pr" && in.MergeMode != "direct" {
			return nil, &store.Error{Status: 400, Code: "INVALID", Message: "mergeMode must be pr or direct"}
		}
		// Check the spaces first so a typo does not leave a half-made project behind.
		known, err := s.Store.Spaces()
		if err != nil {
			return nil, err
		}
		for _, sp := range in.Spaces {
			found := false
			for _, k := range known {
				found = found || k.ID == sp
			}
			if !found {
				return nil, &store.Error{Status: 404, Code: "NOT_FOUND", Message: "space " + sp + " not found"}
			}
		}
		p, err := s.Store.CreateProject(in.ID, in.Name, in.Repo, in.TargetBranch)
		if err != nil {
			return nil, err
		}
		for _, sp := range in.Spaces {
			if err := s.Store.AssignSpace(p.ID, sp); err != nil {
				return nil, err
			}
		}
		if in.MergeMode == "direct" {
			return s.Store.SaveSettings(p.ID, []byte(`{"mergeMode":"direct"}`))
		}
		return p, nil
	})
	a("PUT /api/v1/projects/{p}/spaces/{s}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return ok(s.Store.AssignSpace(r.PathValue("p"), r.PathValue("s")))
	})
	a("DELETE /api/v1/projects/{p}/spaces/{s}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return ok(s.Store.UnassignSpace(r.PathValue("p"), r.PathValue("s")))
	})
	a("GET /api/v1/projects/{p}/checks", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.ProjectChecks(r.PathValue("p"))
	})
	a("POST /api/v1/projects/{p}/checks", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return ok(s.Store.RecheckProject(r.PathValue("p"), r.URL.Query().Get("space"))) // ?space= checks one space
	})
	a("GET /api/v1/projects/{p}/docs", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.DocsCheck(r.PathValue("p"))
	})
	// PM drafts a project description from what the access check saw; it lands in the inbox as a knowledge
	// proposal and is written to the repository only once approved.
	a("POST /api/v1/projects/{p}/docs/draft", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		if s.DraftDoc == nil {
			return nil, &store.Error{Status: 503, Code: "UNAVAILABLE", Message: "PM 没有在运行"}
		}
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 3*time.Minute)
		defer cancel()
		return s.DraftDoc(ctx, r.PathValue("p"))
	})
	a("POST /api/v1/projects/{p}/bots", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in struct {
			Role    string `json:"role"`
			Name    string `json:"name"`
			Engine  string `json:"engine"`
			SpaceID string `json:"engineSpaceId"`
		}
		if err := decode(r, &in, 4<<10); err != nil {
			return nil, err
		}
		return s.Store.AddBoundBot(r.PathValue("p"), in.Role, in.Name, in.SpaceID, in.Engine)
	})
	a("GET /api/v1/engines", func(http.ResponseWriter, *http.Request, *store.Session) (any, error) {
		return s.Store.Engines()
	})
	a("PUT /api/v1/engines/{key}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in engine.CustomDef
		if err := decode(r, &in, 8<<10); err != nil {
			return nil, err
		}
		in.Key = r.PathValue("key")
		return s.Store.SaveCustomEngine(in)
	})
	a("PUT /api/v1/engines/{key}/api", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		if r.PathValue("key") != engine.APIEngineKey {
			return nil, &store.Error{Status: 410, Code: "GONE", Message: "该操作已下线，请使用独立的 API 引擎"}
		}
		var in store.EngineAPIInput
		if err := decode(r, &in, 4<<10); err != nil {
			return nil, err
		}
		return s.Store.SaveEngineAPI(r.PathValue("key"), in)
	})
	// API engine instances (T-265): add, edit, switch on/off, delete, test. Keys go in, only masked keys come out.
	instanceID := func(r *http.Request) (int64, error) {
		id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
		if err != nil || id <= 0 {
			return 0, &store.Error{Status: 404, Code: "NOT_FOUND", Message: "找不到这个 API 引擎实例"}
		}
		return id, nil
	}
	a("GET /api/v1/api-engines", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.APIInstances(r.URL.Query().Get("enabled") == "1")
	})
	// The thinking efforts a model takes (built-in price table), for the instance form.
	a("GET /api/v1/api-engines/efforts", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return pricing.ChoicesFor(r.URL.Query().Get("model")), nil
	})
	// The selectable instances: switched-off ones are left out.
	a("GET /api/v1/api-engines/choices", func(http.ResponseWriter, *http.Request, *store.Session) (any, error) {
		return s.Store.APIInstances(true)
	})
	a("POST /api/v1/api-engines", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in store.APIInstanceInput
		if err := decode(r, &in, 4<<10); err != nil {
			return nil, err
		}
		return s.Store.CreateAPIInstance(in)
	})
	a("GET /api/v1/api-engines/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		id, err := instanceID(r)
		if err != nil {
			return nil, err
		}
		return s.Store.APIInstance(id)
	})
	a("PATCH /api/v1/api-engines/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		id, err := instanceID(r)
		if err != nil {
			return nil, err
		}
		var in store.APIInstanceInput
		if err := decode(r, &in, 4<<10); err != nil {
			return nil, err
		}
		return s.Store.UpdateAPIInstance(id, in)
	})
	a("POST /api/v1/api-engines/{id}/enabled", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		id, err := instanceID(r)
		if err != nil {
			return nil, err
		}
		var in struct {
			Enabled *bool `json:"enabled"`
		}
		if err := decode(r, &in, 1<<10); err != nil {
			return nil, err
		}
		if in.Enabled == nil {
			return nil, &store.Error{Status: 400, Code: "INVALID", Message: "请说明启用还是停用（enabled: true 或 false）"}
		}
		return s.Store.SetAPIInstanceEnabled(id, *in.Enabled)
	})
	a("DELETE /api/v1/api-engines/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		id, err := instanceID(r)
		if err != nil {
			return nil, err
		}
		return ok(s.Store.DeleteAPIInstance(id))
	})
	a("POST /api/v1/api-engines/{id}/test", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		id, err := instanceID(r)
		if err != nil {
			return nil, err
		}
		ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), time.Minute)
		defer cancel()
		return s.Store.TestAPIInstance(ctx, id)
	})
	a("POST /api/v1/tasks/{id}/engine-mode", func(http.ResponseWriter, *http.Request, *store.Session) (any, error) {
		return nil, &store.Error{Status: 410, Code: "GONE", Message: "该操作已下线，请在 bot 详情里选择引擎"}
	})
	a("DELETE /api/v1/engines/{key}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return ok(s.Store.DeleteCustomEngine(r.PathValue("key")))
	})
	a("POST /api/v1/spaces/{id}/quota-reset", func(_ http.ResponseWriter, r *http.Request, session *store.Session) (any, error) {
		var in struct {
			Engine   string `json:"engine"`
			CancelID int64  `json:"cancelId"`
		}
		if err := decode(r, &in, 1<<10); err != nil {
			return nil, err
		}
		return ok(s.Store.ResetQuota(r.PathValue("id"), in.Engine, session.User, in.CancelID))
	})
	a("GET /api/space/usage", func(_ http.ResponseWriter, _ *http.Request, _ *store.Session) (any, error) {
		spaces, err := s.Store.Spaces()
		if err != nil {
			return nil, err
		}
		usage := make(map[string]*model.SpaceResources, len(spaces))
		for _, sp := range spaces {
			if sp.State == "online" {
				usage[sp.ID] = sp.Resources
			} else {
				usage[sp.ID] = nil
			}
		}
		return usage, nil
	})
	a("POST /api/v1/spaces/{id}/cleanup", s.requestCleanup)
	a("PATCH /api/v1/spaces/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in struct {
			Slots     *int `json:"slots"`
			HeavyRuns *int `json:"heavyRuns"`
		}
		if err := decode(r, &in, 1<<10); err != nil {
			return nil, err
		}
		var sp *model.Space
		var err error
		if in.Slots != nil {
			if sp, err = s.Store.SetSlots(r.PathValue("id"), *in.Slots); err != nil {
				return nil, err
			}
		}
		if in.HeavyRuns != nil {
			if sp, err = s.Store.SetHeavyRuns(r.PathValue("id"), *in.HeavyRuns); err != nil {
				return nil, err
			}
		}
		if sp == nil {
			return nil, &store.Error{Status: 400, Code: "INVALID", Message: "要改槽位（slots）或同时验收数（heavyRuns）"}
		}
		return sp, nil
	})
	a("DELETE /api/v1/spaces/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return ok(s.Store.DeleteSpace(r.PathValue("id")))
	})
	a("POST /api/v1/projects/{p}/tasks", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in struct {
			store.NewTask
			Tasks []store.NewTask `json:"tasks"`
		}
		if err := decode(r, &in, 64<<10); err != nil {
			return nil, err
		}
		project := r.PathValue("p")
		tasks := in.Tasks
		if tasks == nil {
			tasks = []store.NewTask{in.NewTask}
		}
		// The pool chooses at run time. Use one available bot as a placeholder.
		var placeholder string
		for i := range tasks {
			if tasks[i].Bot != "" && tasks[i].Bot != "auto" {
				continue
			}
			if placeholder == "" {
				bots, err := s.Store.Bots(project)
				if err != nil {
					return nil, err
				}
				for _, b := range bots {
					if b.Role == "dev" && b.Enabled && b.EngineKey != "" {
						placeholder = b.ID
						break
					}
				}
			}
			tasks[i].Pool = true
			tasks[i].Bot = placeholder
		}
		if in.Tasks == nil {
			return s.Store.CreateTask(project, tasks[0])
		}
		created, err := s.Store.CreateTasks(project, in.Title, tasks)
		if err != nil {
			return nil, err
		}
		return map[string]any{"tasks": created}, nil
	})
	a("GET /api/v1/runs/{id}/log", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		lines, err := s.Store.RunLog(r.PathValue("id"), 400)
		if err != nil {
			return nil, err
		}
		return map[string]any{"lines": lines}, nil
	})
	a("POST /api/v1/runs/{id}/cancel", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		err := s.Store.CancelRun(r.PathValue("id"))
		if err == nil {
			s.wakeSpaces()
		}
		return ok(err)
	})
}

// origin is the address spaces use to reach this server.
func (s *Server) origin(r *http.Request) string {
	if s.PublicURL != "" {
		return strings.TrimRight(s.PublicURL, "/")
	}
	scheme := "http"
	if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

// releasePath is where the binary called name (cadora-<os>-<arch>) is: <data>/releases, then
// $CADORA_RELEASES (the container image ships all platforms there), then this server's own binary for its
// own platform. The returned path may not exist.
func (s *Server) releasePath(name string) string {
	path := filepath.Join(s.DataDir, "releases", name)
	if _, err := os.Stat(path); err != nil {
		if dir := os.Getenv(brand.EnvPrefix + "RELEASES"); dir != "" {
			path = filepath.Join(dir, name)
		}
	}
	if _, err := os.Stat(path); err != nil && name == fmt.Sprintf("cadora-%s-%s", runtime.GOOS, runtime.GOARCH) {
		if self, err := os.Executable(); err == nil {
			path = self
		}
	}
	return path
}

// spaceUpdate offers this server's binary when the space side of the space's program differs from this
// server's (store.Detected.Build) and this server has a binary for its platform. A space running a newer
// release is not taken back. Builds without a version ("dev", from source) are left alone, and
// $CADORA_SPACE_AUTO_UPDATE=off turns it off.
func (s *Server) spaceUpdate(version string, det store.Detected) *store.SpaceUpdate {
	if s.Version == "" || s.Version == "dev" || version == "" || version == "dev" || version == s.Version ||
		isNewerRelease(version, s.Version) || (det.Build != "" && det.Build == s.SpaceBuild) {
		return nil
	}
	if os.Getenv(brand.EnvPrefix+"SPACE_AUTO_UPDATE") == "off" {
		return nil
	}
	name := fmt.Sprintf("cadora-%s-%s", det.OS, det.Arch)
	if !downloadName.MatchString(name) {
		return nil
	}
	sum, size, err := s.releaseSums.get(s.releasePath(name))
	if err != nil {
		return nil
	}
	return &store.SpaceUpdate{Version: s.Version, Revision: store.SpaceRevision, Build: s.SpaceBuild, URL: "/download/" + name, SHA256: sum, Size: size}
}

// describeSuffix is what git describe adds to the last tag for later commits: a build after that release,
// which a semantic version comparison would call a pre-release before it.
var describeSuffix = regexp.MustCompile(`-\d+-g[0-9a-f]+(-dirty)?$`)

// isNewerRelease: both are release versions and the space's is the same or higher. Images built from a
// branch ("dev-<commit>") have no order; taking them for "not lower" once left every space on the dev
// channel without updates (T-909).
func isNewerRelease(spaceVersion, serverVersion string) bool {
	if describeSuffix.MatchString(spaceVersion) || describeSuffix.MatchString(serverVersion) {
		return false
	}
	cmp, ok := compareVersions(spaceVersion, serverVersion)
	return ok && cmp >= 0
}

func compareVersions(a, b string) (int, bool) {
	pa, ok := parseVersion(a)
	if !ok {
		return 0, false
	}
	pb, ok := parseVersion(b)
	if !ok {
		return 0, false
	}
	n := len(pa.core)
	if len(pb.core) > n {
		n = len(pb.core)
	}
	for i := 0; i < n; i++ {
		var va, vb int
		if i < len(pa.core) {
			va = pa.core[i]
		}
		if i < len(pb.core) {
			vb = pb.core[i]
		}
		if va != vb {
			if va < vb {
				return -1, true
			}
			return 1, true
		}
	}
	if pa.pre == pb.pre {
		return 0, true
	}
	if pa.pre == "" {
		return 1, true
	}
	if pb.pre == "" {
		return -1, true
	}
	return comparePreRelease(pa.pre, pb.pre), true
}

type parsedVersion struct {
	core []int
	pre  string
}

func parseVersion(raw string) (parsedVersion, bool) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return parsedVersion{}, false
	}
	if s[0] == 'v' || s[0] == 'V' {
		s = s[1:]
	}
	if i := strings.IndexByte(s, '+'); i >= 0 {
		s = s[:i]
	}
	var pre string
	if i := strings.IndexByte(s, '-'); i >= 0 {
		pre = s[i+1:]
		s = s[:i]
	}
	if s == "" {
		return parsedVersion{}, false
	}
	parts := strings.Split(s, ".")
	core := make([]int, len(parts))
	for i, p := range parts {
		if p == "" {
			return parsedVersion{}, false
		}
		for j := 0; j < len(p); j++ {
			if p[j] < '0' || p[j] > '9' {
				return parsedVersion{}, false
			}
		}
		v, err := strconv.Atoi(p)
		if err != nil {
			return parsedVersion{}, false
		}
		core[i] = v
	}
	return parsedVersion{core: core, pre: pre}, true
}

func comparePreRelease(a, b string) int {
	pa := strings.Split(a, ".")
	pb := strings.Split(b, ".")
	n := len(pa)
	if len(pb) < n {
		n = len(pb)
	}
	for i := 0; i < n; i++ {
		if pa[i] == pb[i] {
			continue
		}
		na, errA := strconv.Atoi(pa[i])
		nb, errB := strconv.Atoi(pb[i])
		if errA == nil && errB == nil {
			if na < nb {
				return -1
			}
			return 1
		}
		if errA == nil {
			return -1
		}
		if errB == nil {
			return 1
		}
		if pa[i] < pb[i] {
			return -1
		}
		return 1
	}
	if len(pa) < len(pb) {
		return -1
	}
	if len(pa) > len(pb) {
		return 1
	}
	return 0
}

// decodeSpaceDetected keeps the rest of a hello report usable when its capabilities cannot be parsed.
// An invalid capability value gets revision zero so spaceUpdate offers the current program.
func decodeSpaceDetected(raw json.RawMessage) (store.Detected, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(raw, &fields); err != nil {
		return store.Detected{}, fmt.Errorf("decode detected report: %w", err)
	}
	featureRaw := fields["features"]
	delete(fields, "features")
	base, err := json.Marshal(fields)
	if err != nil {
		return store.Detected{}, fmt.Errorf("decode detected report: %w", err)
	}
	var detected store.Detected
	if err := json.Unmarshal(base, &detected); err != nil {
		return store.Detected{}, fmt.Errorf("decode detected report: %w", err)
	}
	if len(featureRaw) == 0 || string(featureRaw) == "null" {
		detected.Features = nil
		return detected, nil
	}
	if err := json.Unmarshal(featureRaw, &detected.Features); err != nil {
		detected.Revision = 0
		detected.Features = nil
		return detected, fmt.Errorf("decode features: %w", err)
	}
	return detected, nil
}

// sumCache remembers binaries' SHA-256 by path, size and modification time: spaces say hello every 30s.
type sumCache struct {
	mu sync.Mutex
	m  map[string]sumEntry
}

type sumEntry struct {
	size int64
	mod  time.Time
	sum  string
}

func (c *sumCache) get(path string) (string, int64, error) {
	fi, err := os.Stat(path)
	if err != nil {
		return "", 0, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if e, ok := c.m[path]; ok && e.size == fi.Size() && e.mod.Equal(fi.ModTime()) {
		return e.sum, e.size, nil
	}
	f, err := os.Open(path)
	if err != nil {
		return "", 0, err
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return "", 0, err
	}
	if c.m == nil {
		c.m = map[string]sumEntry{}
	}
	sum := hex.EncodeToString(h.Sum(nil))
	c.m[path] = sumEntry{size: fi.Size(), mod: fi.ModTime(), sum: sum}
	return sum, fi.Size(), nil
}

//go:embed assets/install.sh
var installScript string

var downloadName = regexp.MustCompile(`^cadora-(linux|darwin)-(amd64|arm64)$`)

// installRoutes serve the installer and binaries without a login: the control plane is where a new machine
// gets the software. Binaries come from <data>/releases, then $CADORA_RELEASES (the container image ships
// all platforms there), then this server's own binary for its own platform.
func (s *Server) installRoutes(mux *http.ServeMux) {
	mux.HandleFunc("GET /install.sh", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/x-shellscript; charset=utf-8")
		io.WriteString(w, strings.ReplaceAll(installScript, "__BASE__", s.origin(r)))
	})
	mux.HandleFunc("GET /download/{name}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		if !downloadName.MatchString(name) || brand.Binary != "cadora" && !strings.HasPrefix(name, brand.Binary) {
			http.NotFound(w, r)
			return
		}
		f, err := os.Open(s.releasePath(name))
		if err != nil {
			http.Error(w, "no binary for this platform on this server: build it with scripts/release.sh and copy it to "+filepath.Join(s.DataDir, "releases"), http.StatusNotFound)
			return
		}
		defer f.Close()
		w.Header().Set("Content-Type", "application/octet-stream")
		w.Header().Set("Content-Disposition", "attachment; filename="+name)
		http.ServeContent(w, r, name, time.Time{}, f)
	})
}

// A manual request only asks the next regular heartbeat to measure its existing
// cleanup pass. The browser supplies neither paths nor task state.
type cleanupRequest struct {
	notified atomic.Bool
	id       string
	done     chan *store.CleanupResult
}

func (s *Server) cleanupHeartbeat(space string, result *store.CleanupResult) string {
	v, ok := s.manualCleanup.Load(space)
	if !ok {
		return ""
	}
	req := v.(*cleanupRequest)
	if result == nil || result.ID != req.id {
		return req.id
	}
	select {
	case req.done <- result:
	default:
	}
	return ""
}

func (s *Server) requestCleanup(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	id := r.PathValue("id")
	list, err := s.Store.Spaces()
	if err != nil {
		return nil, err
	}
	for _, sp := range list {
		if sp.ID != id {
			continue
		}
		if sp.State != "online" || sp.Resources == nil {
			return nil, &store.Error{Status: 409, Code: "SPACE_UNAVAILABLE", Message: "空间离线或节点尚未支持清理"}
		}
		req := &cleanupRequest{id: rand.Text(), done: make(chan *store.CleanupResult, 1)}
		if _, busy := s.manualCleanup.LoadOrStore(id, req); busy {
			return nil, &store.Error{Status: 409, Code: "CLEANUP_BUSY", Message: "该空间正在清理"}
		}
		defer s.manualCleanup.Delete(id)
		select {
		case result := <-req.done:
			// Store.Hello saved the new figures before acknowledging the pass.
			if c := s.overview; c != nil && c.cache != nil {
				c.cache.mu.Lock()
				clear(c.cache.entries)
				c.cache.mu.Unlock()
			}
			return result, nil
		case <-r.Context().Done():
			return nil, r.Context().Err()
		case <-time.After(90 * time.Second):
			return nil, &store.Error{Status: 504, Code: "CLEANUP_TIMEOUT", Message: "等待空间上报清理结果超时"}
		}
	}
	return nil, &store.Error{Status: 404, Code: "NOT_FOUND", Message: "空间不存在"}
}
