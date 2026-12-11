package api

import (
	"context"
	_ "embed"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"

	"cadora/internal/brand"
	"cadora/internal/engine"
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
		id, err := s.Store.SpaceByToken(strings.TrimSpace(token))
		if err != nil {
			writeErr(w, err)
			return
		}
		out, err := fn(w, r, id)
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

// errWritten tells spaceAuth the handler already wrote the response (file downloads).
var errWritten = errors.New("response written")

// SlotsHeader carries the space's current slot count on every /space/v1/next answer.
const SlotsHeader = "X-Cadora-Slots"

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
			Version  string         `json:"version"`
			Detected store.Detected `json:"detected"`
			Running  []string       `json:"running"`
			Work     []string       `json:"work"` // worktree directories the space keeps
			// Reuse: worktree directory → the run now using it (a rework dev run that took it over).
			Reuse map[string]string `json:"reuse"`
		}
		if err := decode(r, &in, 256<<10); err != nil {
			return nil, err
		}
		reply, err := s.Store.Hello(id, in.Version, in.Detected, in.Running)
		if err != nil {
			return reply, err
		}
		reply.Clean, err = s.Store.StaleWork(in.Work, in.Reuse)
		return reply, err
	}))
	mux.Handle("POST /space/v1/projects/{p}/checks", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var in struct {
			Items    []store.CheckItem `json:"items"`
			Branches []string          `json:"branches"` // the repository's branches (newer spaces)
			Facts    *store.RepoFacts  `json:"facts"`    // what the space saw in the repository (newer spaces)
		}
		if err := decode(r, &in, 256<<10); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, s.Store.SaveCheck(id, r.PathValue("p"), in.Items, in.Branches, in.Facts)
	}))
	mux.Handle("POST /space/v1/projects/{p}/knowledge", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var in struct {
			SHA       string            `json:"sha"`
			Files     map[string]string `json:"files"`
			Unchanged bool              `json:"unchanged"`
		}
		if err := decode(r, &in, 2<<20); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, s.Store.SaveKnowledge(id, r.PathValue("p"), in.SHA, in.Files, in.Unchanged)
	}))
	mux.Handle("POST /space/v1/next", s.spaceAuth(func(w http.ResponseWriter, r *http.Request, id string) (any, error) {
		ctx, cancel := context.WithTimeout(r.Context(), NextPoll)
		defer cancel()
		tick := time.NewTicker(time.Second)
		defer tick.Stop()
		// Every answer carries the space's slot count, so a change made in the app reaches the space at
		// its next poll (not only at its next hello). A change during the wait ends the wait early.
		slots := s.Store.SpaceSlots(id)
		for {
			spec, err := s.Store.NextRun(id)
			now := s.Store.SpaceSlots(id)
			w.Header().Set(SlotsHeader, strconv.Itoa(now))
			if err != nil || spec != nil || now != slots {
				return spec, err
			}
			select {
			case <-ctx.Done():
				return nil, nil
			case <-tick.C:
			}
		}
	}))
	mux.Handle("POST /space/v1/runs/{id}/events", s.spaceAuth(func(_ http.ResponseWriter, r *http.Request, id string) (any, error) {
		var evs []store.RunEvent
		if err := decode(r, &evs, 4<<20); err != nil {
			return nil, err
		}
		cancel, err := s.Store.RunEvents(id, r.PathValue("id"), evs)
		return map[string]bool{"cancel": cancel}, err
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
		path, ctype, err := s.Store.Artifact(r.PathValue("id"))
		if err != nil {
			return nil, err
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
		if err := decode(r, &res, 64<<10); err != nil {
			return nil, err
		}
		return ok(s.Store.FinishRun(id, r.PathValue("id"), res))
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
		return ok(s.Store.RecheckProject(r.PathValue("p")))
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
			Role   string `json:"role"`
			Name   string `json:"name"`
			Engine string `json:"engine"`
		}
		if err := decode(r, &in, 4<<10); err != nil {
			return nil, err
		}
		return s.Store.AddBot(r.PathValue("p"), in.Role, in.Name, in.Engine)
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
	a("DELETE /api/v1/engines/{key}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return ok(s.Store.DeleteCustomEngine(r.PathValue("key")))
	})
	a("PATCH /api/v1/spaces/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in struct {
			Slots int `json:"slots"`
		}
		if err := decode(r, &in, 1<<10); err != nil {
			return nil, err
		}
		return s.Store.SetSlots(r.PathValue("id"), in.Slots)
	})
	a("DELETE /api/v1/spaces/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return ok(s.Store.DeleteSpace(r.PathValue("id")))
	})
	a("POST /api/v1/projects/{p}/tasks", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in store.NewTask
		if err := decode(r, &in, 64<<10); err != nil {
			return nil, err
		}
		return s.Store.CreateTask(r.PathValue("p"), in)
	})
	a("GET /api/v1/runs/{id}/log", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		lines, err := s.Store.RunLog(r.PathValue("id"), 400)
		if err != nil {
			return nil, err
		}
		return map[string]any{"lines": lines}, nil
	})
	a("POST /api/v1/runs/{id}/cancel", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return ok(s.Store.CancelRun(r.PathValue("id")))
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
		f, err := os.Open(path)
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
