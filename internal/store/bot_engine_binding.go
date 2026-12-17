package store

import (
	"database/sql"
	"errors"
	"fmt"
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

type dispatchBinding struct {
	space, name, state, key string
	disabled                bool
}

const (
	noDispatchBinding    = "该 bot 还没有绑定引擎（空间-引擎）"
	dispatchSpaceOffline = "空间不在线"
)

func readDispatchBinding(q dbq, botID string) (dispatchBinding, error) {
	var b dispatchBinding
	err := q.QueryRow(`SELECT s.id, s.name, s.state, b.engine_key, NOT b.enabled FROM bots b
		JOIN spaces s ON s.id=b.engine_space_id WHERE b.id=? AND NOT b.deleted`, botID).
		Scan(&b.space, &b.name, &b.state, &b.key, &b.disabled)
	if errors.Is(err, sql.ErrNoRows) {
		err = nil
	}
	return b, err
}

func (b dispatchBinding) unavailable(q dbq, botID, kind string) string {
	if b.space == "" || b.key == "" {
		return noDispatchBinding
	}
	var reason string
	switch {
	case b.disabled:
		reason = "bot 已停用"
	case b.state == "disabled":
		reason = "空间已停用"
	case b.state == "offline":
		reason = dispatchSpaceOffline
	default:
		// Command-based verification needs the space, but does not launch an engine.
		if kind == "verify" && !aiVerifier(b.key) || engineAvailable(q, b.space, b.key, botID) {
			return ""
		}
		reason = engineUnavailableReason(q, b.space, b.key, botID)
	}
	return fmt.Sprintf("空间「%s」的引擎「%s」不可用：%s", b.name, apiInstanceDisplay(q, b.key), reason)
}

func engineUnavailableReason(q dbq, spaceID, key, botID string) string {
	if blocked := apiInstanceBlocked(q, key); blocked != "" {
		return blocked
	}
	if apiNoInstance(q, key) {
		return "所有 API 引擎实例都已停用，请在「设置 → 引擎」启用实例"
	}
	if missing := apiEngineMissing(q, key); len(missing) > 0 {
		return "API 引擎未配置完整（缺 " + strings.Join(missing, "、") + "），请在「设置 → 引擎 → API 引擎」补全"
	}
	var reasons []string
	for _, k := range apiAccountKeys(q, key) {
		var state, reason, limitBot string
		var until int64
		var used float64
		err := q.QueryRow(`SELECT state, limit_reason, limit_bot, limited_until, utilization FROM engine_accounts
			WHERE space_id=? AND engine=?`, spaceID, engineLabel(k)).Scan(&state, &reason, &limitBot, &until, &used)
		switch {
		case errors.Is(err, sql.ErrNoRows), state == "missing" && err == nil:
			reason = "空间未报告此引擎可用"
		case err != nil:
			reason = "读取空间的引擎状态失败"
		case state == "limited" && (limitBot == "" || limitBot == botID):
			reason = firstNonEmpty(reason, "引擎已暂停")
			if until > 0 {
				reason += "（" + atBeijing(until, "01-02 15:04") + " 可重试）"
			}
		case used >= 1:
			reason = "引擎额度已用完"
		default:
			reason = "空间未报告此引擎可用"
		}
		if k != key {
			reason = apiInstanceDisplay(q, k) + "：" + reason
		}
		reasons = append(reasons, reason)
	}
	return strings.Join(reasons, "；")
}

func reportDispatchBindingFailure(tx *sql.Tx, now int64, taskID, projectID, kind, reason string) error {
	state := "ready"
	if kind == "verify" {
		state = "verifying" // keep the queued verification in its current phase
	}
	result, err := tx.Exec(`UPDATE tasks SET state=?, parked_reason=?, updated=?
		WHERE id=? AND (state<>? OR parked_reason<>?)`, state, reason, now, taskID, state, reason)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil || n == 0 {
		return err
	}
	return say(tx, now, projectID, "pm", chatLine{
		Text:   taskID + " 暂时派不出去，我把它留在队列里等引擎可用。",
		TaskID: taskID, Detail: reason,
	})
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
