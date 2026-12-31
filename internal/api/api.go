// Package api is the control plane's HTTP interface for the web app.
package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"cadora/internal/brand"
	"cadora/internal/cadoraissue"
	"cadora/internal/events"
	"cadora/internal/model"
	"cadora/internal/provider"
	"cadora/internal/store"
)

const csrfHeader = "X-CSRF-Token"

type Server struct {
	Store        *store.Store
	CadoraIssues *cadoraissue.Service
	Events       *events.Hub
	DataDir      string
	Version      string
	SpaceBuild   string // spacebuild.ID of this program: spaces with another one are offered it

	releaseSums sumCache // SHA-256 of the binaries offered to spaces as updates
	// PublicURL is how spaces reach this server (used in join commands); empty means "the address the browser used".
	PublicURL string
	// OnUserMessage is told about each message the person posts (PM picks it up). Optional.
	OnUserMessage func(*model.Message)
	// Models picks each project's PM model and the helper model (API engine instances, chatmodel.Resolver).
	// Nil: the mock.
	Models Models
	// DraftDoc asks PM to draft the project description as a knowledge proposal. Optional.
	DraftDoc func(ctx context.Context, projectID string) (*store.Proposal, error)

	// CacheTTL bounds how long the overview, bot and conversation lists are reused when nothing is
	// written (any write ends it sooner). 0: defaultCacheTTL; negative: no caching.
	CacheTTL time.Duration
	// SlowRequest and StallRequest are when a request is logged as slow, and as stalled while still
	// running. 0: defaultSlowRequest, defaultStallRequest.
	SlowRequest, StallRequest time.Duration

	manualCleanup sync.Map // space ID -> *cleanupRequest
	wakeMu        sync.Mutex
	wakeCh        chan struct{}
	overview      *overviewCache
	reads         *readCache
	metrics       *requestMetrics
}

func (s *Server) wakeWait() <-chan struct{} {
	s.wakeMu.Lock()
	if s.wakeCh == nil {
		s.wakeCh = make(chan struct{})
	}
	ch := s.wakeCh
	s.wakeMu.Unlock()
	return ch
}

func (s *Server) wakeSpaces() {
	s.wakeMu.Lock()
	if s.wakeCh != nil {
		close(s.wakeCh)
		s.wakeCh = nil
	}
	s.wakeMu.Unlock()
}

func (s *Server) cacheTTL() time.Duration {
	if s.CacheTTL == 0 {
		return defaultCacheTTL
	}
	return s.CacheTTL
}

// cached serves read from the read cache under key and notes the hit or miss for the request's timing.
func (s *Server) cached(r *http.Request, key string, read func() (any, error)) (any, error) {
	v, hit, err := s.reads.get(key, read)
	noteCache(r, hit)
	return v, err
}

type handler func(w http.ResponseWriter, r *http.Request, ses *store.Session) (any, error)

// Handler serves the API under /api/v1 and the web app from ui (nil to serve the API only).
func (s *Server) Handler(ui fs.FS) http.Handler {
	mux := http.NewServeMux()
	s.reads = newReadCache(s.cacheTTL(), s.Store.Generation)
	s.metrics = newRequestMetrics(s.SlowRequest, s.StallRequest, func() time.Duration { return s.Store.DBStats().WaitDuration })
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok\n")) })
	mux.HandleFunc("POST /api/v1/login", s.login)
	a := func(pattern string, fn handler) {
		if strings.Contains(pattern, " /api/v1/tasks/{id}") {
			fn = s.taskInProject(fn)
		}
		mux.Handle(pattern, s.auth(fn))
	}

	a("POST /api/v1/logout", s.logout)
	a("GET /api/v1/me", func(_ http.ResponseWriter, _ *http.Request, ses *store.Session) (any, error) {
		return map[string]any{"user": ses.User, "csrf": ses.CSRF, "version": s.Version, "product": brand.Name}, nil
	})
	s.providerRoutes(a)
	s.modelTierRoutes(a)
	s.automationRoutes(a)
	s.slotPolicyRoutes(a)
	s.cadoraIssueRoutes(a)
	a("GET /api/v1/projects", func(http.ResponseWriter, *http.Request, *store.Session) (any, error) { return s.Store.Projects() })
	a("GET /api/v1/projects/{p}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.Project(r.PathValue("p"))
	})
	a("PATCH /api/v1/projects/{p}/settings", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		raw, err := readBody(r, 16<<10)
		if err != nil {
			return nil, err
		}
		return s.Store.SaveSettings(r.PathValue("p"), raw)
	})
	a("GET /api/v1/projects/{p}/knowledge", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.KnowledgeView(r.PathValue("p"))
	})
	a("POST /api/v1/projects/{p}/knowledge", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		// The person writes a knowledge file: their own proposal, approved at once.
		var in struct {
			Path    string `json:"path"`
			Content string `json:"content"`
			Reason  string `json:"reason"`
		}
		if err := decode(r, &in, 64<<10); err != nil {
			return nil, err
		}
		p, err := s.Store.ProposeKnowledge(r.PathValue("p"), in.Path, in.Content, in.Reason, "person")
		if err != nil {
			return nil, err
		}
		return s.Store.ReviewProposal(p.ID, true)
	})
	// Project memory (design §7.7): constraints and facts PM keeps; the person confirms or deletes them.
	a("GET /api/v1/projects/{p}/memories", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.Memories(r.PathValue("p"))
	})
	a("POST /api/v1/projects/{p}/memories", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in struct {
			Text string   `json:"text"`
			Tags []string `json:"tags"`
		}
		if err := decode(r, &in, 8<<10); err != nil {
			return nil, err
		}
		return s.Store.Remember(r.PathValue("p"), in.Text, in.Tags, "", "user", false)
	})
	a("PATCH /api/v1/projects/{p}/memories/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in struct {
			State string `json:"state"`
		}
		if err := decode(r, &in, 1<<10); err != nil {
			return nil, err
		}
		if err := s.Store.SetMemoryState(r.PathValue("p"), r.PathValue("id"), in.State); err != nil {
			return nil, err
		}
		return map[string]bool{"ok": true}, nil
	})
	a("GET /api/v1/proposals/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.Proposal(r.PathValue("id"))
	})
	a("POST /api/v1/proposals/{id}/{verdict}", func(_ http.ResponseWriter, r *http.Request, sess *store.Session) (any, error) {
		who := ""
		if sess != nil {
			who = sess.User
		}
		switch r.PathValue("verdict") {
		case "approve":
			return s.Store.ReviewProposalAs(r.PathValue("id"), true, who)
		case "reject":
			return s.Store.ReviewProposalAs(r.PathValue("id"), false, who)
		}
		return nil, store.Fail(404, "NOT_FOUND", "unknown verdict")
	})
	a("GET /api/v1/projects/{p}/spend", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.SpendToday(r.PathValue("p"))
	})
	// Quota usage per bot and engine (T-76). window: 5h (default), 24h or 7d. Reads time out on their own
	// (504) and touch nothing the runs depend on.
	a("GET /api/v1/projects/{p}/quota", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.ProjectQuota(r.Context(), r.PathValue("p"), r.URL.Query().Get("window"))
	})
	a("GET /api/v1/bots/{id}/quota", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.BotQuota(r.Context(), r.PathValue("id"), r.URL.Query().Get("window"))
	})
	// First-screen summary: spaces and slots, tasks, spend and budget, inbox in one parallel read, cached
	// until the next write (or CacheTTL).
	s.overview = newOverviewCache(s.cacheTTL(), s.overviewSources()...)
	s.overview.cache.gen = s.Store.Generation
	a("GET /api/v1/projects/{p}/overview", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		sum := s.overview.get(r.PathValue("p"))
		noteCache(r, sum.Cached)
		if sum.Cached {
			noteDetail(r, "from cache, built earlier: "+sum.timings())
		} else {
			noteDetail(r, sum.timings())
		}
		return sum, nil
	})
	a("GET /api/v1/projects/{p}/bots", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		p := r.PathValue("p")
		return s.cached(r, "bots:"+p, func() (any, error) {
			if _, err := s.Store.Project(p); err != nil {
				return nil, err
			}
			// Deleted bots too (marked deleted): past tasks and messages still show them. The team list filters them.
			return s.Store.BotsOnRecord(p)
		})
	})
	// Bots the group chat can @ now. Not cached: availability follows space heartbeats.
	a("GET /api/v1/projects/{p}/mention-candidates", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.MentionCandidates(r.PathValue("p"))
	})
	a("GET /api/v1/projects/{p}/tasks", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		if _, err := s.Store.Project(r.PathValue("p")); err != nil {
			return nil, err
		}
		return s.Store.Tasks(r.PathValue("p"))
	})
	a("GET /api/v1/bots", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.cached(r, "bots", func() (any, error) { return s.Store.BotsOnRecord("") })
	})
	a("GET /api/v1/bots/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.BotDetail(r.PathValue("id"))
	})
	a("DELETE /api/v1/bots/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return ok(s.Store.DeleteBot(r.PathValue("id")))
	})
	a("POST /api/v1/bots/{id}/restore", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.RestoreBot(r.PathValue("id"))
	})
	a("GET /api/v1/projects/{p}/branches", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.ProjectBranches(r.PathValue("p"))
	})
	a("PUT /api/v1/projects/{p}/target-branch", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in struct {
			Branch string `json:"branch"`
		}
		if err := decode(r, &in, 4<<10); err != nil {
			return nil, err
		}
		return s.Store.SetTargetBranch(r.PathValue("p"), in.Branch)
	})
	a("PATCH /api/v1/bots/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var p store.BotPatch
		if err := decode(r, &p, 16<<10); err != nil {
			return nil, err
		}
		id := r.PathValue("id")
		if p.Engine != nil && p.EngineSpace == nil {
			bot, err := s.Store.Bot(id)
			if err != nil {
				return nil, err
			}
			// PM can configure its control-plane model before joining any worker space.
			if bot.Role != "pm" || bot.EngineBinding != nil {
				return nil, &store.Error{Status: 400, Code: "INVALID", Message: "engineSpaceId and engineKey must be supplied together"}
			}
		}
		return s.Store.UpdateBot(id, p)
	})
	a("GET /api/v1/tasks/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.ReadDB(r.Context(), "task_detail", r.PathValue("id")).Task(r.PathValue("id"))
	})
	a("PATCH /api/v1/tasks/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		// Priority, size and labels; changing them does not move the task in the queue.
		var p store.TaskPatch
		if err := decode(r, &p, 4<<10); err != nil {
			return nil, err
		}
		return s.Store.UpdateTask(r.PathValue("id"), p)
	})
	a("GET /api/v1/projects/{p}/labels", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		// The label picker: preset labels plus the custom ones this project's tasks already use.
		return s.Store.Labels(r.PathValue("p"))
	})
	a("GET /api/v1/projects/{p}/slot-shares", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.SlotShares(r.PathValue("p"))
	})
	a("GET /api/v1/projects/{p}/queue", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.Queue(r.PathValue("p"))
	})
	a("POST /api/v1/tasks/{id}/move", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		// Dragging, pinning to the top and PM moving a task up all come here. Body: {"position": k} (1 is the
		// front) or {"top": true}. The answer is the whole queue in its new order.
		var in struct {
			Position int  `json:"position"`
			Top      bool `json:"top"`
		}
		if err := decode(r, &in, 4<<10); err != nil {
			return nil, err
		}
		if in.Top {
			in.Position = 1
		}
		return s.Store.MoveTask(r.PathValue("id"), in.Position)
	})
	a("GET /api/v1/tasks/{id}/verification", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		v, err := s.Store.LatestVerification(r.PathValue("id"))
		if err != nil || v != nil {
			return v, err
		}
		return map[string]any{"checks": []any{}, "screenshots": []any{}}, nil
	})
	// The structured result of the task's latest verification (T-328): items, progress, rework, merge.
	// A task without one gets {state:"", summary} — show the summary as before.
	a("GET /api/v1/tasks/{id}/acceptance", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.AcceptanceResult(r.PathValue("id"))
	})
	a("GET /api/v1/tasks/{id}/runs", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		if _, err := s.Store.Task(r.PathValue("id")); err != nil {
			return nil, err
		}
		return s.Store.Runs(r.PathValue("id"))
	})
	// His rejections with notes (where each point was, its kind, the criterion it became), oldest first.
	a("GET /api/v1/tasks/{id}/rejections", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		if _, err := s.Store.Task(r.PathValue("id")); err != nil {
			return nil, err
		}
		return s.Store.Rejections(r.PathValue("id"))
	})
	a("GET /api/v1/tasks/{id}/usage", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		if _, err := s.Store.Task(r.PathValue("id")); err != nil {
			return nil, err
		}
		return s.Store.TaskUsage(r.PathValue("id"))
	})
	// PM patrol records (T-154): ?open=1 leaves out the ones that cleared up.
	a("GET /api/v1/projects/{id}/anomalies", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		if _, err := s.Store.Project(r.PathValue("id")); err != nil {
			return nil, err
		}
		list, err := s.Store.Anomalies(r.PathValue("id"), r.URL.Query().Get("open") == "1")
		if err != nil {
			return nil, err
		}
		at, trigger, err := s.Store.LastPatrol()
		return map[string]any{"anomalies": list, "lastPatrolAt": at, "lastTrigger": trigger}, err
	})
	// Dispatch diagnosis and self-healing (T-171): run right here, never queued, take no slot.
	a("GET /api/v1/projects/{id}/dispatch", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return s.Store.DiagnoseDispatch(r.PathValue("id"))
	})
	a("POST /api/v1/projects/{id}/dispatch/heal", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		res, err := s.Store.HealDispatch(r.PathValue("id"))
		if err == nil && (len(res.Released)+res.ReleasedOther > 0 || len(res.Requeued) > 0) {
			s.wakeSpaces()
		}
		return res, err
	})
	a("GET /api/v1/tasks/{id}/anomalies", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		if _, err := s.Store.Task(r.PathValue("id")); err != nil {
			return nil, err
		}
		return s.Store.TaskAnomalies(r.PathValue("id"))
	})
	a("POST /api/v1/tasks/{id}/actions/{action}", func(_ http.ResponseWriter, r *http.Request, ses *store.Session) (any, error) {
		if r.PathValue("action") == "skip_design" || r.PathValue("action") == "skip" {
			// Recorded with who did it (T-20): the signed-in user.
			by := ""
			if ses != nil {
				by = ses.User
			}
			skip := s.Store.SkipDesign
			if r.PathValue("action") == "skip" {
				skip = s.Store.SkipStep
			}
			t, err := skip(r.PathValue("id"), by)
			if err == nil {
				s.wakeSpaces()
			}
			return t, err
		}
		var input struct {
			Reason string `json:"reason"`
		}
		if r.PathValue("action") == "cancel" {
			if err := decode(r, &input, 64<<10); err != nil {
				return nil, err
			}
		}
		user := ""
		if ses != nil {
			user = ses.User
		}
		if r.PathValue("action") == "approve" {
			var version int
			if raw := r.URL.Query().Get("planVersion"); raw != "" {
				var err error
				if version, err = strconv.Atoi(raw); err != nil || version < 1 {
					return nil, store.Fail(400, "INVALID", "方案版本必须是正整数")
				}
			}
			t, err := s.Store.ApproveTaskByUser(r.PathValue("id"), user, version)
			if err == nil {
				s.wakeSpaces()
			}
			return t, err
		}
		t, err := s.Store.TaskActionByUser(r.PathValue("id"), r.PathValue("action"), input.Reason, user, r.URL.Query().Get("acceptanceRun"))
		if err == nil {
			s.wakeSpaces()
		}
		return t, err
	})
	a("POST /api/v1/decisions/{id}/choose", func(_ http.ResponseWriter, r *http.Request, ses *store.Session) (any, error) {
		var in struct {
			Option string `json:"option"`
		}
		if err := decode(r, &in, 4<<10); err != nil {
			return nil, err
		}
		user := ""
		if ses != nil {
			user = ses.User
		}
		d, reply, err := s.Store.DecideWithReplyAs(r.PathValue("id"), in.Option, user)
		if err != nil {
			return nil, err
		}
		s.wakeSpaces()
		if reply != nil && s.OnUserMessage != nil {
			s.OnUserMessage(reply)
		}
		return d, nil
	})
	a("GET /api/v1/spaces", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		// ?project=<id> adds each space's slot split for that project (T-744).
		if p := r.URL.Query().Get("project"); p != "" {
			return s.Store.ProjectSpaces(p)
		}
		return s.Store.Spaces()
	})
	// ?project=<id> lists only that project's items (T-755); without it, every project's.
	a("GET /api/v1/inbox", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		if p := r.URL.Query().Get("project"); p != "" {
			return s.Store.InboxFor(p)
		}
		return s.Store.Inbox()
	})
	a("POST /api/v1/inbox/read", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var body struct {
			IDs []string `json:"ids"`
		}
		if err := decode(r, &body, 64<<10); err != nil {
			return nil, err
		}
		return ok(s.Store.MarkInboxRead(body.IDs))
	})
	a("POST /api/v1/inbox/{key}/dismiss", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return ok(s.Store.DismissInbox(r.PathValue("key")))
	})
	// The home list, at most ?limit= entries (default and cap store.MaxConversations). ?project=<id> keeps
	// only that project's conversations and counts (T-755).
	a("GET /api/v1/conversations", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		limit, err := intParam(r, "limit")
		if err != nil {
			return nil, err
		}
		if p := r.URL.Query().Get("project"); p != "" {
			return s.cached(r, fmt.Sprintf("conversations:%s:%d", p, limit), func() (any, error) { return s.Store.ProjectConversations(p, limit) })
		}
		return s.cached(r, fmt.Sprintf("conversations:%d", limit), func() (any, error) { return s.Store.ConversationsN(limit) })
	})
	// A page of a chat, oldest first: the newest ?limit= messages (default store.DefaultMessagePage, cap
	// store.MaxMessagePage), or with ?before=<message id> the ones just older. The body stays a plain list;
	// X-Has-More says older messages remain and X-Next-Before is the ID to pass as before for them.
	a("GET /api/v1/conversations/{id}/messages", func(w http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		limit, err := intParam(r, "limit")
		if err != nil {
			return nil, err
		}
		msgs, more, err := s.Store.ReadDB(r.Context(), "messages_page", r.PathValue("id")).MessagesPage(r.PathValue("id"), limit, r.URL.Query().Get("before"))
		if err != nil {
			return nil, err
		}
		w.Header().Set("X-Has-More", fmt.Sprint(more))
		if more && len(msgs) > 0 {
			w.Header().Set("X-Next-Before", msgs[0].ID)
		}
		noteDetail(r, fmt.Sprintf("%d messages, more=%v", len(msgs), more))
		return msgs, nil
	})
	a("POST /api/v1/conversations/{id}/messages", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in struct {
			Text   string   `json:"text"`
			To     string   `json:"to"`
			Images []string `json:"images"`
			// ReplyTo is the id of the message this one quotes (T-444).
			ReplyTo string `json:"replyToMessageId"`
			// Intent "mention" is a group chat @: the bot only acknowledges it (T-665); without it a note
			// to a bot reaches its task (the task page's 插话).
			Intent string `json:"intent"`
		}
		if err := decode(r, &in, 64<<10); err != nil {
			return nil, err
		}
		if len(in.Images) > 0 && !s.acceptsImages(r.PathValue("id")) {
			// Refused before anything is stored: the app keeps the text and the images and offers to send the text alone.
			return nil, &store.Error{Status: 422, Code: "IMAGES_UNSUPPORTED", Message: fmt.Sprintf("PM 当前用的模型 %s 不支持图片（或还没开启看图片），消息没有发出，文字已保留。模型支持图片的话，到「设置 → 引擎」给这个 API 引擎打开「能看图片」", s.pmModel(r.PathValue("id")).Name())}
		}
		m, err := s.Store.PostUserIntent(r.PathValue("id"), in.Text, in.To, in.Images, strings.TrimSpace(in.ReplyTo), strings.TrimSpace(in.Intent))
		if err == nil && s.OnUserMessage != nil {
			s.OnUserMessage(m)
		}
		return m, err
	})
	a("POST /api/v1/conversations/{id}/messages/{reply}/retry", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		if s.OnUserMessage == nil {
			return nil, &store.Error{Status: 503, Code: "PM_UNAVAILABLE", Message: "PM 暂时无法接收消息"}
		}
		m, err := s.Store.ClaimPMRetry(r.PathValue("id"), r.PathValue("reply"))
		if err != nil {
			return nil, err
		}
		s.OnUserMessage(m)
		return map[string]string{"messageId": m.ID}, nil
	})
	a("POST /api/v1/conversations/{id}/images", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		// The raw image is the body; the file name rides in a header (URL-encoded) so no multipart parsing is needed.
		name, _ := url.QueryUnescape(r.Header.Get("X-File-Name"))
		data, err := readBody(r, store.MaxImageBytes)
		if err != nil {
			var se *store.Error
			if errors.As(err, &se) && se.Code == "TOO_LARGE" {
				return nil, &store.Error{Status: 413, Code: "TOO_LARGE", Message: fmt.Sprintf("「%s」超过 %d MB，压缩或截取一部分后再发", name, store.MaxImageBytes>>20)}
			}
			return nil, err
		}
		return s.Store.AddImage(r.PathValue("id"), name, data)
	})
	mux.Handle("GET /api/v1/images/{id}", s.auth(func(w http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		path, img, err := s.Store.ImageFile(r.PathValue("id"))
		if err != nil {
			return nil, err
		}
		f, err := os.Open(path)
		if err != nil {
			return nil, &store.Error{Status: 404, Code: "NOT_FOUND", Message: "image file is missing"}
		}
		defer f.Close()
		w.Header().Set("Content-Type", img.Mime)
		w.Header().Set("Cache-Control", "private, max-age=86400, immutable")
		w.Header().Set("Content-Security-Policy", "default-src 'none'; sandbox")
		if r.URL.Query().Get("download") != "" {
			w.Header().Set("Content-Disposition", mime.FormatMediaType("attachment", map[string]string{"filename": img.Name}))
		}
		io.Copy(w, f)
		return nil, nil
	}))
	a("POST /api/v1/conversations/{id}/read", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		return ok(s.Store.MarkRead(r.PathValue("id")))
	})
	a("GET /api/v1/events", s.stream)
	// Request timing: per-route counts and times, cache hits, and the recent slow or stalled requests.
	a("GET /api/v1/debug/requests", func(http.ResponseWriter, *http.Request, *store.Session) (any, error) {
		snapshot := s.metrics.snapshot()
		snapshot["database"] = s.Store.DBTiming()
		return snapshot, nil
	})
	s.webSpaceRoutes(a)
	s.spaceRoutes(mux)
	mux.Handle("GET /api/v1/prototypes/{id}/view", s.auth(s.prototype))
	s.siteRoutes(mux)
	a("GET /api/v1/prototypes/{id}", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		id := r.PathValue("id")
		p, err := s.Store.Prototype(id)
		if err == nil || !protoID.MatchString(id) {
			return p, err
		}
		// Demo prototypes are plain files: describe them from the task that points at them.
		if _, ferr := os.Stat(filepath.Join(s.DataDir, "prototypes", id, "index.html")); ferr != nil {
			return nil, err
		}
		if t, terr := s.Store.TaskByPrototype(id); terr == nil {
			state := "draft"
			if t.State != "awaiting_approval" {
				state = "approved"
			}
			return &store.Prototype{ID: id, TaskID: t.ID, Version: 1, State: state, Note: t.Summary, Screenshots: []model.Screenshot{}}, nil
		}
		return nil, err
	})
	// Send a task back with every point at once: each note tied to a criterion, a screenshot region, the
	// prototype or a page, and tagged with its kind (dev tasks under review and prototypes waiting for him).
	// Send a prototype back with PM's recorded notes (review_prototype), on his click: PM's catch.
	a("POST /api/v1/tasks/{id}/reject-with-pm-review", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		t, err := s.Store.RejectWithPMReview(r.PathValue("id"))
		if err == nil {
			s.wakeSpaces()
		}
		return t, err
	})
	a("POST /api/v1/tasks/{id}/reject", func(_ http.ResponseWriter, r *http.Request, ses *store.Session) (any, error) {
		var in struct {
			Notes []store.RejectNote `json:"notes"`
		}
		if err := decode(r, &in, 64<<10); err != nil {
			return nil, err
		}
		user := ""
		if ses != nil {
			user = ses.User
		}
		t, err := s.Store.RejectTask(r.PathValue("id"), user, in.Notes)
		if err == nil {
			s.wakeSpaces()
		}
		return t, err
	})
	// Answers typed under a waiting plan's questions, saved without sending the plan back.
	a("PUT /api/v1/tasks/{id}/plan-answers", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in struct {
			PlanVersion int                    `json:"planVersion"`
			Answers     []store.PlanCardAnswer `json:"answers"`
		}
		if err := decodeAnswer(r, &in); err != nil {
			return nil, err
		}
		if len(in.Answers) == 0 {
			return nil, store.Fail(400, "EMPTY_ANSWER", "没有收到答复内容，请填写后再保存")
		}
		if in.PlanVersion < 1 {
			return nil, errPlanVersion
		}
		return s.Store.SavePlanAnswers(r.PathValue("id"), in.PlanVersion, in.Answers)
	})
	a("POST /api/v1/tasks/{id}/feedback", func(_ http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		var in struct {
			Images      []string               `json:"images"`
			Text        string                 `json:"text"`
			PlanVersion int                    `json:"planVersion"`
			Answers     []store.PlanCardAnswer `json:"answers"`
			// Refine: "按答复完善方案" — the answers are the point, so at least one is required.
			Refine bool `json:"refine"`
		}
		if err := decodeAnswer(r, &in); err != nil {
			return nil, err
		}
		if t, err := s.Store.Task(r.PathValue("id")); err == nil && t.Kind == "plan" {
			// Only free-form feedback may leave the version out: it applies to the one waiting.
			if in.PlanVersion < 0 || in.PlanVersion == 0 && len(in.Answers) > 0 {
				return nil, errPlanVersion
			}
			revise := s.Store.RevisePlanWithAnswers
			if in.Refine {
				revise = s.Store.RefinePlanWithAnswers
			}
			revised, err := revise(t.ID, in.PlanVersion, in.Text, in.Answers)
			if err == nil {
				s.wakeSpaces()
			}
			return revised, err
		}
		return s.Store.PrototypeFeedback(r.PathValue("id"), in.Text, in.Images...)
	})
	mux.Handle("GET /api/v1/artifacts/{id}", s.auth(func(w http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
		path, ctype, err := s.Store.Artifact(r.PathValue("id"))
		if err != nil {
			return nil, err
		}
		f, err := os.Open(path)
		if err != nil {
			return nil, &store.Error{Status: 404, Code: "NOT_FOUND", Message: "artifact file is missing"}
		}
		defer f.Close()
		w.Header().Set("Content-Type", ctype)
		w.Header().Set("Cache-Control", "private, max-age=86400, immutable")
		io.Copy(w, f)
		return nil, nil
	}))

	mux.HandleFunc("/api/", func(w http.ResponseWriter, _ *http.Request) {
		writeErr(w, &store.Error{Status: 404, Code: "NOT_FOUND", Message: "no such endpoint"})
	})
	// The installer and binaries are served also without the web app: spaces update themselves from them.
	s.installRoutes(mux)
	if ui != nil {
		mime.AddExtensionType(".webmanifest", "application/manifest+json")
		files := http.FileServerFS(ui)
		hashed := regexp.MustCompile(`^/assets/[^/]+-[a-zA-Z0-9_-]{8}\.[a-zA-Z0-9]+$`)
		mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
			switch {
			case r.URL.Path == "/" || r.URL.Path == "/index.html":
				w.Header().Set("Cache-Control", "no-cache")
				// FileServer redirects index.html to ./; serve the probe directly.
				r = r.Clone(r.Context())
				r.URL.Path = "/"
			case hashed.MatchString(r.URL.Path):
				if _, err := fs.Stat(ui, r.URL.Path[1:]); err == nil {
					w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
				}
			}
			files.ServeHTTP(w, r)
		})
	}
	return s.metrics.wrap(secureHeaders(mux))
}

// intParam reads an optional non-negative integer query parameter (0 when absent).
func intParam(r *http.Request, name string) (int, error) {
	v := r.URL.Query().Get(name)
	if v == "" {
		return 0, nil
	}
	n, err := strconv.Atoi(v)
	if err != nil || n < 0 {
		return 0, &store.Error{Status: 400, Code: "INVALID", Message: name + " must be a non-negative integer"}
	}
	return n, nil
}

// Models is where the server finds the chat models (chatmodel.Resolver).
type Models interface {
	PM(projectID string) provider.Provider
	AssistName() (key, name string)
}

// pmModel is the model reading a conversation ("pm:<project>", "group:<project>", …).
func (s *Server) pmModel(conversation string) provider.Provider {
	_, projectID, _ := strings.Cut(conversation, ":")
	if s.Models == nil || projectID == "" {
		return provider.Mock{}
	}
	return s.Models.PM(projectID)
}

// acceptsImages reports whether the model reading the chat can take images.
func (s *Server) acceptsImages(conversation string) bool {
	return provider.AcceptsImages(s.pmModel(conversation))
}

func ok(err error) (any, error) {
	if err != nil {
		return nil, err
	}
	return map[string]bool{"ok": true}, nil
}

func secureHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		if !strings.HasPrefix(r.URL.Path, "/api/v1/prototypes/") && !strings.HasPrefix(r.URL.Path, store.SitePath) {
			h.Set("X-Frame-Options", "DENY")
			h.Set("Content-Security-Policy", "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-src 'self'; frame-ancestors 'none'")
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, err error) {
	var se *store.Error
	if errors.As(err, &se) {
		writeJSON(w, se.Status, map[string]any{"error": se})
		return
	}
	log.Printf("internal error: %v", err)
	writeJSON(w, 500, map[string]any{"error": store.Error{Code: "INTERNAL", Message: "internal error"}})
}

func readBody(r *http.Request, limit int64) ([]byte, error) {
	raw, err := io.ReadAll(io.LimitReader(r.Body, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(raw)) > limit {
		return nil, &store.Error{Status: 413, Code: "TOO_LARGE", Message: "request body too large"}
	}
	return raw, nil
}

func decode(r *http.Request, v any, limit int64) error {
	dec := json.NewDecoder(io.LimitReader(r.Body, limit))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil && !errors.Is(err, io.EOF) {
		return &store.Error{Status: 400, Code: "INVALID_JSON", Message: err.Error()}
	}
	return nil
}

var errPlanVersion = store.Fail(400, "INVALID", "答复要写明对应的方案版本 planVersion（正整数）")

// decodeAnswer reads an answer or feedback body strictly: one JSON object of the expected shape and
// nothing after it, so a malformed or cut-off body is refused with the reason.
func decodeAnswer(r *http.Request, v any) error {
	raw, err := readBody(r, 64<<10)
	if err != nil {
		return err
	}
	raw = bytes.TrimSpace(raw)
	if len(raw) == 0 {
		return store.Fail(400, "EMPTY_ANSWER", "没有收到答复内容，请填写后再提交")
	}
	if raw[0] != '{' {
		return store.Fail(400, "INVALID_JSON", "答复格式不正确：内容必须是一个 JSON 对象")
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	err = dec.Decode(v)
	if err == nil {
		if _, err = dec.Token(); errors.Is(err, io.EOF) {
			return nil
		}
		err = errors.New("JSON 对象后面还有多余内容")
	}
	return store.Fail(400, "INVALID_JSON", "答复格式不正确：%v", err)
}

// taskInProject serves a /tasks/{id} route within ?project=<id>: a task of another project, or of unknown
// owner, is not found there, for reading and for changing (T-800). Without the parameter any task is served.
func (s *Server) taskInProject(fn handler) handler {
	return func(w http.ResponseWriter, r *http.Request, ses *store.Session) (any, error) {
		if p := r.URL.Query().Get("project"); p != "" {
			id := r.PathValue("id")
			if owner := s.Store.ConversationProject("task:" + id); owner != p || p == store.UnknownProject {
				return nil, store.Fail(404, "NOT_FOUND", "task %s not found", id)
			}
		}
		return fn(w, r, ses)
	}
}

func (s *Server) auth(fn handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := r.Cookie(brand.SessionCookie)
		if err != nil {
			writeErr(w, &store.Error{Status: 401, Code: "UNAUTHORIZED", Message: "log in first"})
			return
		}
		operation := "api.auth"
		switch r.Pattern {
		case "GET /api/v1/tasks/{id}":
			operation = "task_detail.auth"
		case "GET /api/v1/conversations/{id}/messages":
			operation = "messages_page.auth"
		case "GET /api/v1/projects/{p}/overview":
			operation = "overview.auth"
		}
		ses, err := s.Store.SessionUserContext(r.Context(), c.Value, operation)
		if err == nil && r.Method != http.MethodGet && r.Header.Get(csrfHeader) != ses.CSRF {
			err = &store.Error{Status: 403, Code: "CSRF", Message: "missing or wrong " + csrfHeader + " header"}
		}
		if err != nil {
			writeErr(w, err)
			return
		}
		out, err := fn(w, r, ses)
		if err != nil {
			writeErr(w, err)
			return
		}
		if out != nil {
			writeJSON(w, http.StatusOK, out)
		}
	})
}

func (s *Server) login(w http.ResponseWriter, r *http.Request) {
	var in struct {
		User     string `json:"user"`
		Password string `json:"password"`
	}
	if err := decode(r, &in, 8<<10); err != nil {
		writeErr(w, err)
		return
	}
	ses, err := s.Store.Login(in.User, in.Password)
	if err != nil {
		writeErr(w, err)
		return
	}
	http.SetCookie(w, &http.Cookie{Name: brand.SessionCookie, Value: ses.Secret, Path: "/", HttpOnly: true,
		Secure: r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https", SameSite: http.SameSiteStrictMode, MaxAge: int(store.SessionTTL.Seconds())})
	writeJSON(w, http.StatusOK, ses)
}

func (s *Server) logout(w http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	if c, err := r.Cookie(brand.SessionCookie); err == nil {
		if err := s.Store.Logout(c.Value); err != nil {
			return nil, err
		}
	}
	http.SetCookie(w, &http.Cookie{Name: brand.SessionCookie, Value: "", Path: "/", MaxAge: -1})
	return map[string]bool{"ok": true}, nil
}

// stream sends change notifications as server-sent events; the client refetches the named topics.
func (s *Server) stream(w http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	fl, okFlush := w.(http.Flusher)
	if !okFlush {
		return nil, fmt.Errorf("streaming unsupported")
	}
	h := w.Header()
	h.Set("Content-Type", "text/event-stream")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Accel-Buffering", "no")
	ch, cancel := s.Events.Subscribe()
	defer cancel()
	fmt.Fprint(w, "retry: 3000\n\n")
	fl.Flush()
	ping := time.NewTicker(25 * time.Second)
	defer ping.Stop()
	for {
		select {
		case <-r.Context().Done():
			return nil, nil
		case topics := <-ch:
			b, _ := json.Marshal(topics)
			fmt.Fprintf(w, "event: change\ndata: %s\n\n", b)
			fl.Flush()
		case <-ping.C:
			// A named event, not a comment: the browser sees it and can tell a live stream from one a
			// proxy is buffering or has silently dropped.
			fmt.Fprint(w, "event: ping\ndata: {}\n\n")
			fl.Flush()
		}
	}
}

var protoID = regexp.MustCompile(`^P-[0-9]{1,9}$`)

// prototype serves a design prototype's HTML for a sandboxed iframe: its own strict CSP, no access to the app's origin.
func (s *Server) prototype(w http.ResponseWriter, r *http.Request, _ *store.Session) (any, error) {
	id := r.PathValue("id")
	if !protoID.MatchString(id) {
		return nil, &store.Error{Status: 404, Code: "NOT_FOUND", Message: "prototype not found"}
	}
	var html []byte
	var err error
	if p, perr := s.Store.Prototype(id); perr == nil && (p.HTML != "" || p.Branch != "" || p.CommitSHA != "") {
		if p.HTML == "" {
			return nil, &store.Error{Status: 404, Code: "NOT_FOUND", Message: "prototype " + id + " has no html"}
		}
		path, _, aerr := s.Store.Artifact(p.HTML)
		if aerr != nil {
			return nil, aerr
		}
		html, err = os.ReadFile(path)
	} else {
		// Demo prototypes are plain files under the data directory.
		html, err = os.ReadFile(filepath.Join(s.DataDir, "prototypes", id, "index.html"))
	}
	if errors.Is(err, os.ErrNotExist) {
		return nil, &store.Error{Status: 404, Code: "NOT_FOUND", Message: "prototype " + id + " not found"}
	}
	if err != nil {
		return nil, err
	}
	h := w.Header()
	h.Set("Content-Type", "text/html; charset=utf-8")
	h.Set("Cache-Control", "no-store")
	h.Set("X-Frame-Options", "SAMEORIGIN")
	h.Set("Content-Security-Policy", "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; frame-ancestors 'self'")
	w.Write(html)
	return nil, nil
}
