package store

import (
	"database/sql"
	"errors"
	"strings"

	"cadora/internal/model"
)

// botBindingSpace resolves older callers' engine-only requests at write time.
// NULL means a default bot is waiting for its project's first space. An empty
// string means its bound space was removed and the bot needs an explicit rebind.
func botBindingSpace(tx *sql.Tx, projectID, key string, requested *string, current sql.NullString) (any, error) {
	if requested != nil {
		var id string
		err := tx.QueryRow("SELECT id FROM spaces WHERE id=? AND id<>''", *requested).Scan(&id)
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fail(400, "INVALID", "select an existing space for engine %s", key)
		}
		return id, err
	}
	if current.Valid {
		return current.String, nil
	}
	var id string
	err := tx.QueryRow(`SELECT s.id FROM spaces s
		ORDER BY EXISTS(SELECT 1 FROM space_assignments a WHERE a.project_id=? AND a.space_id=s.id) DESC,
		         EXISTS(SELECT 1 FROM engine_accounts e WHERE e.space_id=s.id AND e.engine=? AND e.state='ok') DESC,
		         s.rowid LIMIT 1`, projectID, engineLabel(key)).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	return id, err
}

func botBoundToSpace(q dbq, botID, spaceID string) bool {
	var bound bool
	return q.QueryRow("SELECT COALESCE(engine_space_id=?,0) FROM bots WHERE id=? AND enabled AND NOT deleted", spaceID, botID).Scan(&bound) == nil && bound
}

func backfillImportedBindings(tx *sql.Tx) error {
	// Reuse the migration's backfill for imported records with no explicit pair.
	_, backfill, _ := strings.Cut(schemaV63, ";\n")
	_, err := tx.Exec(backfill)
	return err
}

func (s *Store) fillEngineBinding(b *model.Bot) {
	if binding := b.EngineBinding; binding != nil {
		binding.Available = binding.Available && engineAvailable(s.db, binding.SpaceID, binding.EngineKey, b.ID)
		if id, ok := apiInstanceIDOf(binding.EngineKey); ok {
			if instance, err := apiInstanceByID(s.db, id); err == nil && instance.name != "" {
				binding.EngineName = instance.name
			}
		}
	}
}
