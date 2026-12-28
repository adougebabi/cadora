package store

import (
	"database/sql"
	"encoding/json"
	"errors"
)

const slotPolicyKey = "slot_policy"

type SlotOverride struct {
	ID        int64  `json:"id"`
	ProjectID string `json:"projectId"`
	Actor     string `json:"actor"`
	Created   int64  `json:"created"`
	Until     int64  `json:"until"`
}

type SlotPolicy struct {
	ProjectFair bool           `json:"projectFair"`
	Overrides   []SlotOverride `json:"overrides"`
}

// slotPolicyTx reads the fairness switch inside an existing write transaction.
func slotPolicyTx(tx *sql.Tx) bool {
	var raw string
	if tx.QueryRow(`SELECT value FROM config WHERE key=?`, slotPolicyKey).Scan(&raw) != nil {
		return true
	}
	var v struct {
		ProjectFair *bool `json:"projectFair"`
	}
	if json.Unmarshal([]byte(raw), &v) != nil || v.ProjectFair == nil {
		return true
	}
	return *v.ProjectFair
}

func activeOverridesTx(tx *sql.Tx, now int64) ([]SlotOverride, error) {
	rows, err := tx.Query(`SELECT id, project_id, actor, created, until FROM slot_overrides WHERE revoked_at=0 AND until>? ORDER BY id`, now)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []SlotOverride{}
	for rows.Next() {
		var o SlotOverride
		if err := rows.Scan(&o.ID, &o.ProjectID, &o.Actor, &o.Created, &o.Until); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

func (s *Store) SlotPolicy() (SlotPolicy, error) {
	var raw string
	err := s.db.QueryRow(`SELECT value FROM config WHERE key=?`, slotPolicyKey).Scan(&raw)
	fair := true
	if err == nil {
		var v struct {
			ProjectFair *bool `json:"projectFair"`
		}
		if json.Unmarshal([]byte(raw), &v) == nil && v.ProjectFair != nil {
			fair = *v.ProjectFair
		}
	} else if !errors.Is(err, sql.ErrNoRows) {
		return SlotPolicy{}, err
	}
	rows, err := s.db.Query(`SELECT id, project_id, actor, created, until FROM slot_overrides WHERE revoked_at=0 AND until>? ORDER BY id`, s.now())
	if err != nil {
		return SlotPolicy{}, err
	}
	defer rows.Close()
	out := SlotPolicy{ProjectFair: fair, Overrides: []SlotOverride{}}
	for rows.Next() {
		var o SlotOverride
		if err := rows.Scan(&o.ID, &o.ProjectID, &o.Actor, &o.Created, &o.Until); err != nil {
			return SlotPolicy{}, err
		}
		out.Overrides = append(out.Overrides, o)
	}
	return out, rows.Err()
}

func (s *Store) SaveSlotPolicy(projectFair bool) (SlotPolicy, error) {
	err := s.write([]string{"config"}, func(tx *sql.Tx) error {
		b, _ := json.Marshal(map[string]bool{"projectFair": projectFair})
		_, err := tx.Exec(`INSERT INTO config(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, slotPolicyKey, string(b))
		return err
	})
	if err != nil {
		return SlotPolicy{}, err
	}
	return s.SlotPolicy()
}

func (s *Store) CreateSlotOverride(projectID, actor string, hours int) (SlotOverride, error) {
	if hours == 0 {
		hours = 4
	}
	if hours < 1 || hours > 24 {
		return SlotOverride{}, fail(400, "INVALID", "hours must be between 1 and 24")
	}
	var out SlotOverride
	now := s.now()
	err := s.write([]string{"slot_policy"}, func(tx *sql.Tx) error {
		var exists int
		if err := tx.QueryRow(`SELECT 1 FROM projects WHERE id=?`, projectID).Scan(&exists); errors.Is(err, sql.ErrNoRows) {
			return notFound("project", projectID)
		} else if err != nil {
			return err
		}
		var n int
		if err := tx.QueryRow(`SELECT COUNT(*) FROM slot_overrides WHERE project_id=? AND revoked_at=0 AND until>?`, projectID, now).Scan(&n); err != nil {
			return err
		}
		if n > 0 {
			return fail(409, "EXISTS", "project already has an active slot override")
		}
		until := now + int64(hours)*60*60*1000
		res, err := tx.Exec(`INSERT INTO slot_overrides(project_id,actor,created,until) VALUES(?,?,?,?)`, projectID, actor, now, until)
		if err != nil {
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		out = SlotOverride{ID: id, ProjectID: projectID, Actor: actor, Created: now, Until: until}
		return nil
	})
	return out, err
}

func (s *Store) RevokeSlotOverride(id int64, actor string) error {
	now := s.now()
	return s.write([]string{"slot_policy"}, func(tx *sql.Tx) error {
		var until, revoked int64
		err := tx.QueryRow(`SELECT until, revoked_at FROM slot_overrides WHERE id=?`, id).Scan(&until, &revoked)
		if errors.Is(err, sql.ErrNoRows) {
			return notFound("slot override", "")
		}
		if err != nil {
			return err
		}
		if revoked != 0 || until <= now {
			return fail(409, "STATE", "slot override is no longer active")
		}
		_, err = tx.Exec(`UPDATE slot_overrides SET revoked_by=?, revoked_at=? WHERE id=?`, actor, now, id)
		return err
	})
}
