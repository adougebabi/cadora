// Package seed loads the demo scenario (generated from web/src/mock/data.ts by scripts/gen-demo-seed.mjs).
package seed

import (
	_ "embed"
	"encoding/json"
	"os"
	"path/filepath"

	"cadora/internal/model"
	"cadora/internal/store"
)

//go:embed demo.json
var demoJSON []byte

//go:embed prototype-P-9.html
var demoPrototype []byte

type message struct {
	ID             string         `json:"id"`
	ConversationID string         `json:"conversationId"`
	Author         string         `json:"author"`
	Kind           string         `json:"kind"`
	At             int64          `json:"at"`
	Body           map[string]any `json:"body"`
}

type demo struct {
	Projects  []model.Project  `json:"projects"`
	Spaces    []model.Space    `json:"spaces"`
	Bots      []model.Bot      `json:"bots"`
	Tasks     []model.Task     `json:"tasks"`
	Runs      []model.Run      `json:"runs"`
	Messages  []message        `json:"messages"`
	Decisions []model.Decision `json:"decisions"`
	Debts     []model.Debt     `json:"debts"`
	// Knowledge: project → knowledge file path → content (as if a space had synced the repository).
	Knowledge map[string]map[string]string `json:"knowledge"`
	Proposals []store.Proposal             `json:"proposals"`
}

// Demo imports the demo scenario into an empty store, with times rebased to now,
// and writes its prototype into dataDir. Loading it again keeps every record as it is now, including
// answers given since; a database holding other projects is refused.
func Demo(s *store.Store, dataDir string) error {
	var d demo
	if err := json.Unmarshal(demoJSON, &d); err != nil {
		return err
	}
	now := s.Now().UnixMilli()
	at := func(v int64) int64 {
		if v == 0 {
			return 0
		}
		return now + v
	}
	for i := range d.Spaces {
		d.Spaces[i].LastSeen = at(d.Spaces[i].LastSeen)
		for j := range d.Spaces[i].Engines {
			d.Spaces[i].Engines[j].Until = at(d.Spaces[i].Engines[j].Until)
		}
	}
	for i := range d.Bots {
		d.Bots[i].LastSeen = at(d.Bots[i].LastSeen)
	}
	for i := range d.Tasks {
		d.Tasks[i].UpdatedAt = at(d.Tasks[i].UpdatedAt)
		if p := d.Tasks[i].Plan; p != nil {
			p.Created = at(p.Created)
			for j := range p.History {
				p.History[j].Created = at(p.History[j].Created)
			}
		}
	}
	for i := range d.Runs {
		d.Runs[i].StartedAt = at(d.Runs[i].StartedAt)
		d.Runs[i].EndedAt = at(d.Runs[i].EndedAt)
	}
	for i := range d.Decisions {
		d.Decisions[i].CreatedAt = at(d.Decisions[i].CreatedAt)
	}
	for i := range d.Debts {
		d.Debts[i].CreatedAt = at(d.Debts[i].CreatedAt)
	}
	for i := range d.Proposals {
		d.Proposals[i].Created = at(d.Proposals[i].Created)
	}
	in := store.ImportData{Projects: d.Projects, Spaces: d.Spaces, Bots: d.Bots, Tasks: d.Tasks, Runs: d.Runs, Decisions: d.Decisions, Debts: d.Debts, Knowledge: d.Knowledge, Proposals: d.Proposals}
	for _, m := range d.Messages {
		in.Messages = append(in.Messages, model.Message{ID: m.ID, ConversationID: m.ConversationID, Author: m.Author, Kind: m.Kind, At: at(m.At), Body: m.Body})
	}
	loaded, err := hasProjects(s, d.Projects)
	if err != nil {
		return err
	}
	if !loaded {
		if err := s.Import(in); err != nil {
			return err
		}
	}
	for _, project := range d.Projects {
		if err := s.EnsureBuiltinAutomations(project.ID); err != nil {
			return err
		}
	}
	dir := filepath.Join(dataDir, "prototypes", "P-9")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return err
	}
	return os.WriteFile(filepath.Join(dir, "index.html"), demoPrototype, 0o600)
}

// hasProjects reports whether every given project is stored. The import is one transaction, so the
// scenario is either loaded completely or not at all.
func hasProjects(s *store.Store, want []model.Project) (bool, error) {
	stored, err := s.Projects()
	if err != nil {
		return false, err
	}
	ids := map[string]bool{}
	for _, p := range stored {
		ids[p.ID] = true
	}
	for _, p := range want {
		if !ids[p.ID] {
			return false, nil
		}
	}
	return true, nil
}
