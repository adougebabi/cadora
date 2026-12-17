package store

import (
	"database/sql"
	"fmt"
	"slices"
	"testing"
	"time"

	"cadora/internal/model"
)

func joinBindingSpace(t *testing.T, s *Store, name string, engines ...string) string {
	t.Helper()
	invite, err := s.CreateInvite()
	if err != nil {
		t.Fatal(err)
	}
	id, _, err := s.JoinSpace(invite, name, 1, nil, Detected{Engines: engines})
	if err != nil {
		t.Fatal(err)
	}
	if err := s.AssignSpace("demo", id); err != nil {
		t.Fatal(err)
	}
	return id
}

func TestBotEngineBinding(t *testing.T) {
	s, first := schedSetup(t)
	second := joinBindingSpace(t, s, "Claude workspace", "claude")

	bot, err := s.AddBoundBot("demo", "dev", "Bound developer", second, "claude")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := s.CreateTask("demo", NewTask{Title: "Use bound Claude", Bot: bot.ID}); err != nil {
		t.Fatal(err)
	}
	if run, err := s.NextRun(first); err != nil || run != nil {
		t.Fatalf("other space has Claude but cannot claim the bound bot: %+v, %v", run, err)
	}
	if run := claimSlot(t, s, second); run.Engine.Key != "claude" {
		t.Fatalf("claimed with %s", run.Engine.Key)
	}

	var space, key string
	if err := s.db.QueryRow("SELECT engine_space_id, engine_key FROM bots WHERE id=?", bot.ID).Scan(&space, &key); err != nil {
		t.Fatal(err)
	}
	if space != second || key != "claude" {
		t.Fatalf("stored binding = (%q, %q)", space, key)
	}
}

func TestBotEngineBindingUnique(t *testing.T) {
	s, first := schedSetup(t)
	second := joinBindingSpace(t, s, "Codex workspace", "codex")
	bot, err := s.AddBoundBot("demo", "dev", "Developer", first, "claude")
	if err != nil {
		t.Fatal(err)
	}

	codex := "codex"
	patch := BotPatch{Engine: &codex, EngineSpace: &second}
	for range 2 {
		if _, err := s.UpdateBot(bot.ID, patch); err != nil {
			t.Fatal(err)
		}
	}
	missing := "missing"
	if _, err := s.UpdateBot(bot.ID, BotPatch{Engine: &codex, EngineSpace: &missing}); err == nil {
		t.Fatal("unknown space accepted")
	}
	var bindings, matches int
	err = s.db.QueryRow(`SELECT COUNT(engine_space_id), SUM(engine_space_id=? AND engine_key=?) FROM bots WHERE id=?`,
		second, codex, bot.ID).Scan(&bindings, &matches)
	if err != nil || bindings != 1 || matches != 1 {
		t.Fatalf("stored %d bindings, %d matching replacement: %v", bindings, matches, err)
	}
	if _, err := s.CreateTask("demo", NewTask{Title: "Use replacement", Bot: bot.ID}); err != nil {
		t.Fatal(err)
	}
	if run, err := s.NextRun(first); err != nil || run != nil {
		t.Fatalf("old space claimed after replacement: %+v, %v", run, err)
	}
	if run := claimSlot(t, s, second); run.Engine.Key != codex {
		t.Fatalf("replacement used %s", run.Engine.Key)
	}
}

func TestBotEngineBindingMigration(t *testing.T) {
	// The version just before the engine-binding migration (found by content: its number moves at merge time).
	previous := slices.Index(migrations, schemaV63)
	for _, version := range []int{2, previous} {
		t.Run(fmt.Sprintf("from_v%d", version), func(t *testing.T) {
			db, err := sql.Open("sqlite", ":memory:")
			if err != nil {
				t.Fatal(err)
			}
			t.Cleanup(func() { db.Close() })
			db.SetMaxOpenConns(1)
			s := &Store{db: db, Now: time.Now, OnChange: func(...string) {}}
			for _, migration := range migrations[:version] {
				s.testExec(t, migration)
			}
			s.testExec(t, `INSERT INTO projects(id,name,settings,created) VALUES('demo','Demo','{}',1);
				INSERT INTO spaces(id,name,state) VALUES('z-first','First space','online'),('a-last','Latest run space','online');
				INSERT INTO space_assignments VALUES('demo','z-first'),('demo','a-last');
				INSERT INTO engine_accounts(space_id,engine,state) VALUES('z-first','Claude Code','ok'),('a-last','Claude Code','ok');
				INSERT INTO bots(id,project_id,role,name,engine,engine_key,space_id,avatar) VALUES
					('old','demo','dev','Old bot','Claude Code','claude','z-first','{}'),
					('unused','demo','dev','Unused bot','Claude Code','claude','','{}');
				INSERT INTO tasks(id,project_id,kind,title,state,bot_id,updated) VALUES('T-history','demo','dev','History','done','old',1);
				INSERT INTO runs(id,task_id,kind,bot_id,space_id,engine,state,started) VALUES
					('newer','T-history','dev','old','a-last','Claude Code','succeeded',200),
					('older','T-history','dev','old','z-first','Claude Code','succeeded',100),
					('deleted-space','T-history','dev','old','removed','Claude Code','succeeded',300);`)
			s.testExec(t, fmt.Sprintf("PRAGMA user_version=%d", version))
			if err := s.migrate(); err != nil {
				t.Fatal(err)
			}
			assertBinding := func(id, space, name string) {
				t.Helper()
				b, err := s.Bot(id)
				want := model.BotEngineBinding{SpaceID: space, SpaceName: name, EngineKey: "claude", EngineName: "Claude Code", Available: true}
				if err != nil || b.EngineBinding == nil || *b.EngineBinding != want {
					t.Fatalf("binding for %s: %+v, %v", id, b, err)
				}
			}
			assertBinding("old", "a-last", "Latest run space")
			assertBinding("unused", "z-first", "First space")

			// Replay over the installed column after history changes. The chosen pair stays fixed.
			s.testExec(t, "UPDATE runs SET started=400 WHERE id='older'")
			s.testExec(t, fmt.Sprintf("PRAGMA user_version=%d", previous))
			if err := s.migrate(); err != nil {
				t.Fatal(err)
			}
			assertBinding("old", "a-last", "Latest run space")

			if _, err := s.CreateTask("demo", NewTask{Title: "Dispatch after upgrade", Bot: "old"}); err != nil {
				t.Fatal(err)
			}
			if run, err := s.NextRun("z-first"); err != nil || run != nil {
				t.Fatalf("old bot dispatched on wrong space: %+v, %v", run, err)
			}
			if run := claimSlot(t, s, "a-last"); run.Engine.Key != "claude" {
				t.Fatalf("old bot dispatched with %s", run.Engine.Key)
			}
		})
	}
}
