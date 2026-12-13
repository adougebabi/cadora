package store

import "os"

// ---------- what PM can look at: prototypes, their screenshots, a task's reference images ----------

// TaskPrototypeIDs are a task's prototype versions, oldest first.
func (s *Store) TaskPrototypeIDs(taskID string) ([]string, error) {
	rows, err := s.db.Query("SELECT id FROM prototypes WHERE task_id=? ORDER BY version, created", taskID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ids []string
	for rows.Next() {
		var id string
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

// TaskRefImages are the image ids the person gave for a task (design mockups, screenshots).
func (s *Store) TaskRefImages(taskID string) []string {
	var raw string
	s.db.QueryRow("SELECT ref_images FROM tasks WHERE id=?", taskID).Scan(&raw)
	var ids []string
	decodeJSON(raw, &ids)
	return ids
}

// ArtifactData reads an uploaded artifact (a screenshot) with its content type.
func (s *Store) ArtifactData(id string) (contentType string, data []byte, err error) {
	path, ct, err := s.Artifact(id)
	if err != nil {
		return "", nil, err
	}
	data, err = os.ReadFile(path)
	return ct, data, err
}

// ProjectImages refuses image ids that were not sent in one of the project's conversations (PM names
// them, so they are checked rather than trusted).
func (s *Store) ProjectImages(projectID string, ids []string) error {
	_, err := s.projectImages(projectID, ids)
	return err
}
