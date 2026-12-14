package store

import (
	"database/sql"
	"fmt"
	"strings"
)

// Only successful removals are reported. Bytes are logical file sizes, not
// memory released by processes or objects still retained by Git.
type CleanupTotals struct {
	Processes   int   `json:"processes"`
	Directories int   `json:"directories"`
	Branches    int   `json:"branches"`
	Caches      int   `json:"caches"`
	Bytes       int64 `json:"bytes"`
	Unknown     bool  `json:"unknown"`
}

func (c CleanupTotals) Entries() int {
	return c.Directories + c.Processes + c.Branches + c.Caches
}

func (c CleanupTotals) text() string {
	var items []string
	for _, i := range []struct {
		n    int
		unit string
	}{
		{c.Processes, "个残留进程"}, {c.Directories, "个工作目录"}, {c.Branches, "个临时分支"}, {c.Caches, "个依赖缓存"},
	} {
		if i.n > 0 {
			items = append(items, fmt.Sprintf("%d %s", i.n, i.unit))
		}
	}
	space := "释放的空间大小未知"
	if !c.Unknown && c.Directories+c.Caches > 0 {
		mb := float64(c.Bytes) / (1 << 20)
		switch {
		case mb >= 1024:
			space = fmt.Sprintf("释放了 %.2f GB空间", mb/1024)
		case mb > 0 && mb < 0.01:
			space = "释放了不足 0.01 MB空间"
		default:
			value := strings.TrimRight(strings.TrimRight(fmt.Sprintf("%.2f", mb), "0"), ".")
			space = "释放了 " + value + " MB空间"
		}
	}
	return "我清理了 " + strings.Join(items, "、") + "，" + space + "。"
}

// The space supplies counts only. Resolve speaker and destination from local
// assignments, electing the first affected task's bot per project.
func (s *Store) ReportPatrol(space string, results map[string]CleanupTotals) error {
	if len(results) == 0 {
		return nil
	}
	return s.write([]string{TopicMessages}, func(tx *sql.Tx) error {
		rows, err := tx.Query(`SELECT t.id,t.project_id,t.bot_id FROM json_each(?) j
 JOIN tasks t ON t.id=j.key JOIN bots b ON b.id=t.bot_id AND b.project_id=t.project_id
 WHERE `+terminalTask+` AND EXISTS (SELECT 1 FROM runs r WHERE r.space_id=? AND r.task_id=t.id)
 ORDER BY t.id`, encodeJSON(results), space)
		if err != nil {
			return err
		}
		defer rows.Close()
		type group struct {
			bot string
			CleanupTotals
		}
		groups := map[string]*group{}
		for rows.Next() {
			var task, project, bot string
			if err := rows.Scan(&task, &project, &bot); err != nil {
				return err
			}
			r := results[task]
			if r.Entries() == 0 || r.Processes < 0 || r.Directories < 0 || r.Branches < 0 || r.Caches < 0 || r.Bytes < 0 {
				continue
			}
			if r.Directories > 0 {
				if err := recordCommitCleanup(tx, project, task, r); err != nil {
					return err
				}
			}
			g := groups[project]
			if g == nil {
				g = &group{bot: bot}
				groups[project] = g
			}
			g.Add(r)
		}
		if err := rows.Err(); err != nil {
			return err
		}
		for project, g := range groups {
			if _, err := insertMessage(tx, s.now(), "group:"+project, "bot:"+g.bot, "text", map[string]any{"text": g.text(), systemNoticeKey: true}); err != nil {
				return err
			}
		}
		return nil
	})
}

func (g *CleanupTotals) Add(r CleanupTotals) {
	g.Processes += r.Processes
	g.Directories += r.Directories
	g.Branches += r.Branches
	g.Caches += r.Caches
	g.Bytes += r.Bytes
	g.Unknown = g.Unknown || r.Unknown
}

// Patrol runs after completion. Attribute only this task's removals to its latest commit.
func recordCommitCleanup(tx *sql.Tx, project, task string, r CleanupTotals) error {
	var id string
	var count int
	var mb sql.NullFloat64
	err := tx.QueryRow(`SELECT id,coalesce(json_extract(body,'$.commit.cleanup.directories'),0),
 json_extract(body,'$.commit.cleanup.releasedMB') FROM messages
 WHERE conversation_id=? AND kind='result' AND json_extract(body,'$.taskId')=?
 AND json_type(body,'$.commit')='object' ORDER BY at DESC,seq DESC LIMIT 1`, "group:"+project, task).Scan(&id, &count, &mb)
	if err == sql.ErrNoRows {
		return nil
	}
	if err != nil {
		return err
	}
	cleanup := map[string]any{"directories": count + r.Directories}
	// Cache bytes are included in mixed reports and cannot be attributed to work directories.
	if !r.Unknown && r.Caches == 0 && (count == 0 || mb.Valid) {
		cleanup["releasedMB"] = mb.Float64 + float64(r.Bytes)/(1<<20)
	}
	_, err = tx.Exec(`UPDATE messages SET body=json_set(body,'$.commit.cleanup',json(?)) WHERE id=?`, encodeJSON(cleanup), id)
	return err
}
