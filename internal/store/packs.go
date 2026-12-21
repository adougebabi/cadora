package store

import (
	"database/sql"
	"sync"

	"cadora/internal/knowledge"
	"cadora/internal/model"
)

// Stack packs for a project (knowledge/packs.go): detected from the newest tracked-file inventory a space
// reported for the target branch, then the project's settings switch packs on or off. Detection reads the
// whole inventory, so its result is kept per inventory and redone only when a newer one arrives.

type rowQuerier interface {
	QueryRow(query string, args ...any) *sql.Row
}

type packCacheEntry struct {
	at       int64
	detected []knowledge.PackUse
}

var packCache = struct {
	sync.Mutex
	m map[string]packCacheEntry
}{m: map[string]packCacheEntry{}}

// projectPacks returns the packs in use for a project. No inventory yet: only the packs its settings
// switch on.
func projectPacks(q rowQuerier, projectID string) []knowledge.PackUse {
	var settings, target string
	if q.QueryRow("SELECT settings, target_branch FROM projects WHERE id=?", projectID).Scan(&settings, &target) != nil {
		return nil
	}
	var st model.ProjectSettings
	decodeJSON(settings, &st)
	var at int64
	q.QueryRow(`SELECT COALESCE(MAX(at),0) FROM project_checks WHERE project_id=? AND json_valid(facts)
		AND json_extract(facts,'$.target')=? AND json_type(facts,'$.repositoryPaths')='array'`, projectID, target).Scan(&at)
	packCache.Lock()
	e, ok := packCache.m[projectID]
	packCache.Unlock()
	if !ok || e.at != at {
		e = packCacheEntry{at: at}
		if at > 0 {
			var raw string
			if q.QueryRow(`SELECT facts FROM project_checks WHERE project_id=? AND at=? AND json_extract(facts,'$.target')=? LIMIT 1`, projectID, at, target).Scan(&raw) == nil {
				var facts RepoFacts
				decodeJSON(raw, &facts)
				e.detected = knowledge.DetectPacks(facts.RepositoryPaths)
			}
		}
		packCache.Lock()
		packCache.m[projectID] = e
		packCache.Unlock()
	}
	return knowledge.ResolvePacks(e.detected, st.Packs, st.PacksOff)
}
