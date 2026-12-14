package space_test

import (
	"context"
	"io"
	"log"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"
	"time"

	"cadora/internal/api"
	"cadora/internal/events"
	"cadora/internal/space"
	"cadora/internal/store"
)

// TestSlotsFromTheApp: raising a space's slots on the Spaces page lets it run that many runs at once, after
// its next hello, without restarting it.
func TestSlotsFromTheApp(t *testing.T) {
	tmp := t.TempDir()
	origin := filepath.Join(tmp, "origin.git")
	seedRepo := filepath.Join(tmp, "seed")
	run(t, tmp, "git", "init", "-q", "--bare", "-b", "main", origin)
	run(t, tmp, "git", "init", "-q", "-b", "main", seedRepo)
	os.WriteFile(filepath.Join(seedRepo, "README.md"), []byte("hello\n"), 0o644)
	run(t, seedRepo, "git", "add", ".")
	run(t, seedRepo, "git", "commit", "-q", "-m", "init")
	run(t, seedRepo, "git", "push", "-q", origin, "main", "main:dev")

	store.PasswordRounds = 1000
	st, err := store.Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	st.DataDir = filepath.Join(tmp, "control")
	api.NextPoll = 300 * time.Millisecond
	space.HelloEvery = 200 * time.Millisecond
	defer func() { space.HelloEvery = 30 * time.Second }()
	srv := httptest.NewServer((&api.Server{Store: st, Events: events.New(), DataDir: st.DataDir}).Handler(nil))
	defer srv.Close()

	code, _ := st.CreateInvite()
	nodeDir := filepath.Join(tmp, "node")
	cfg, err := space.Join(nodeDir, srv.URL, code, "box", 1, nil)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := st.CreateProject("demo", "Demo", origin, "main"); err != nil {
		t.Fatal(err)
	}
	st.SaveSettings("demo", []byte(`{"mergeMode":"direct"}`))
	st.AssignSpace("demo", cfg.SpaceID)
	bot, err := st.AddBot("demo", "dev", "脚本", "script")
	if err != nil {
		t.Fatal(err)
	}
	// Two tasks on different files that each take a while.
	var ids []string
	for i, f := range []string{"a.txt", "b.txt"} {
		task, err := st.CreateTask("demo", store.NewTask{Title: f, Brief: "sleep 8; echo " + f + " > " + f, Bot: bot.ID, Areas: []string{f}})
		if err != nil {
			t.Fatal(err, i)
		}
		ids = append(ids, task.ID)
	}

	ctx, cancel := context.WithCancel(context.Background())
	node := &space.Node{Dir: nodeDir, Cfg: cfg, Version: "test", Log: log.New(io.Discard, "", 0)}
	stopped := make(chan struct{})
	go func() { node.Run(ctx); close(stopped) }()
	// Stop the node and let its runs and cleanup finish before the temp dir goes away.
	defer func() { cancel(); <-stopped }()

	running := func() int {
		list, _ := st.Spaces()
		if len(list) == 0 {
			return 0
		}
		return list[0].SlotsUsed
	}
	most := 0
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		most = max(most, running())
		time.Sleep(50 * time.Millisecond)
	}
	if most != 1 {
		t.Fatalf("with 1 slot, %d runs went at once", most)
	}

	if _, err := st.SetSlots(cfg.SpaceID, 2); err != nil {
		t.Fatal(err)
	}
	deadline = time.Now().Add(5 * time.Second)
	// The extra worker can claim a second run as soon as the server raises
	// the limit, before the next hello reports the new limit to the node.
	for running() < 2 || node.Slots() != 2 {
		if time.Now().After(deadline) {
			t.Fatalf("after raising the slots to 2, still %d run(s) at once (node slots %d)", running(), node.Slots())
		}
		time.Sleep(50 * time.Millisecond)
	}
}
