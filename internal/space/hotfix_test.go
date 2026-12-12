package space

import (
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/store"
)

type hotfixTransport struct{ http.Handler }

func (h hotfixTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec.Result(), nil
}

func TestHotfixWatch(t *testing.T) {
	origin, n := behindRepo(t, "")
	gitT(t, origin, "update-ref", "refs/heads/dev", "cadora/T-1")
	dev := gitT(t, origin, "rev-parse", "dev")
	main := gitT(t, origin, "rev-parse", "main")
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	handler := (&api.Server{Store: st, Events: events.New()}).Handler(nil)
	code, _ := st.CreateInvite()
	id, token, err := st.JoinSpace(code, "laptop", 1, nil, store.Detected{OS: "linux"})
	if err != nil {
		t.Fatal(err)
	}
	n.Cfg = &Config{SpaceID: id, Token: token, Server: "http://test"}
	n.HTTP = &http.Client{Transport: hotfixTransport{handler}}
	if _, err := st.CreateProject("demo", "Demo", origin, "dev"); err != nil {
		t.Fatal(err)
	}
	if err := st.AssignSpace("demo", n.Cfg.SpaceID); err != nil {
		t.Fatal(err)
	}
	watch := func() {
		t.Helper()
		reply, err := st.Hello(n.Cfg.SpaceID, "test", store.Detected{OS: "linux"}, nil)
		if err != nil || len(reply.Targets) != 1 || !reply.Targets[0].WatchMain {
			t.Fatalf("targets: %+v %v", reply.Targets, err)
		}
		n.watched = time.Time{}
		n.watchTargets(context.Background(), reply.Targets)
	}
	watch()
	if got := gitT(t, origin, "show", "-s", "--format=%P", "dev"); got != dev+" "+main {
		t.Fatalf("parents: %s", got)
	}
	gitT(t, origin, "diff", "--exit-code", "main", "dev", "--", "other.txt")
	gitT(t, origin, "diff", "--exit-code", dev, "dev", "--", "task.txt")
	watch()
	msgs, _ := st.Messages("group:demo")
	count := 0
	for _, m := range msgs {
		if txt, _ := m.Body["text"].(string); strings.Contains(txt, "合回 dev") {
			count++
			if m.Author != "pm" || !strings.HasPrefix(txt, "我") || !strings.Contains(txt, main[:7]) || m.Body["refs"] == nil || !strings.Contains(txt, "another task landed") {
				t.Fatalf("message: %+v", m)
			}
		}
	}
	if count != 1 {
		t.Fatalf("expected one sync announcement: %+v", msgs)
	}
	// Losing a success report after the push must not create another merge.
	if outcome, _, head := n.mergeMain(context.Background(), store.TargetWatch{ProjectID: "demo", Repo: origin}, main); outcome != "merged" || head != gitT(t, origin, "rev-parse", "dev") {
		t.Fatalf("lost report: %s %s", outcome, head)
	}
	// A subsequent direct edit conflicts with dev's independent work.
	dev = gitT(t, origin, "rev-parse", "dev")
	seed := filepath.Join(filepath.Dir(origin), "seed")
	commitFile(t, seed, "task.txt", "hotfix\n", "fix")
	gitT(t, seed, "push", "-q", origin, "main")
	watch()
	watch()
	if gitT(t, origin, "rev-parse", "dev") != dev {
		t.Fatal("conflict changed dev")
	}
	ds, err := st.Decisions("open")
	if err != nil || len(ds) != 1 || ds[0].Kind != "hotfix" {
		t.Fatalf("decisions %+v %v", ds, err)
	}
	msgs, _ = st.Messages("group:demo")
	if len(msgs) < 2 || msgs[len(msgs)-1].Kind != "decision" || msgs[len(msgs)-2].Body["detail"] != "冲突文件：task.txt" {
		t.Fatalf("conflict: %+v", msgs)
	}
	if _, err := st.Decide(ds[0].ID, "retry"); err != nil {
		t.Fatal(err)
	}
	watch()
	ds, _ = st.Decisions("open")
	if len(ds) != 1 {
		t.Fatalf("retry should report the remaining conflict: %+v", ds)
	}
}

func TestHotfixReleaseAndRejectedPush(t *testing.T) {
	origin, n := behindRepo(t, "")
	w := store.TargetWatch{Repo: origin, ProjectID: "demo"}
	gitT(t, origin, "update-ref", "refs/heads/dev", "cadora/T-1")
	dev := gitT(t, origin, "rev-parse", "dev")
	main := gitT(t, origin, "rev-parse", "main")
	hook := filepath.Join(origin, "hooks", "pre-receive")
	if err := os.WriteFile(hook, []byte("#!/bin/sh\nexit 1\n"), 0755); err != nil {
		t.Fatal(err)
	}
	if got, detail, _ := n.mergeMain(context.Background(), w, main); got != "failed" || !strings.Contains(detail, "推送 dev") {
		t.Fatalf("%s %s", got, detail)
	}
	release := gitT(t, origin, "commit-tree", "dev^{tree}", "-p", main, "-p", dev, "-m", "release")
	gitT(t, origin, "update-ref", "refs/heads/main", release)
	if got, detail, _ := n.mergeMain(context.Background(), w, release); got != "release" {
		t.Fatalf("%s %s", got, detail)
	}
	if gitT(t, origin, "rev-parse", "dev") != dev {
		t.Fatal("unexpected dev change")
	}
	gitT(t, origin, "update-ref", "refs/heads/dev", release)
	if got, _, _ := n.mergeMain(context.Background(), w, release); got != "included" {
		t.Fatalf("already synced: %s", got)
	}
}
