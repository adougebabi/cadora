package store

import (
	"database/sql"
	"fmt"
	"log"
)

// ---------- ready tasks without a live run ----------
//
// The scheduler's sweep (requeueOrphans) and the self-heal PM or the person can trigger (HealDispatch)
// recognise the same tasks: ready to start, of a kind that starts with an agent step, and with no run
// queued or running, nor is its latest run one paused until its engine's quota comes back (that run resumes by itself; an older
// quota failure in its history does not count). A plan already queued, awaiting approval or parked is not ready-without-run, so it
// is never queued twice; only a run is added, the plan's answers and limits stay as they are.

// orphanKinds are the task kinds whose first step is queued when they become ready.
const orphanKinds = "('dev','design','knowledge','investigate','plan')"

type orphanTask struct{ id, kind, bot string }

// readyWithoutRun lists them in queue order; projectID "" means every project.
func readyWithoutRun(tx *sql.Tx, projectID string) ([]orphanTask, error) {
	rows, err := tx.Query(`SELECT t.id, t.kind, t.bot_id FROM tasks t WHERE (?='' OR t.project_id=?) AND t.state='ready' AND t.kind IN `+orphanKinds+`
		AND NOT EXISTS (SELECT 1 FROM runs r WHERE r.task_id=t.id AND (r.state IN ('queued','running')
			OR (`+quotaWaitingRun+` AND NOT EXISTS (SELECT 1 FROM runs n WHERE n.task_id=r.task_id AND n.rowid>r.rowid))))
		ORDER BY t.queue_pos, t.id`, projectID, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []orphanTask
	for rows.Next() {
		var o orphanTask
		if err := rows.Scan(&o.id, &o.kind, &o.bot); err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// ---------- plans left without a state by an old reassignment ----------

// repairReassignedPlans gives a legal state back to plan tasks an old reassignment left with an empty
// state (T-671: the running plan run was canceled, the task's state looked up in a map without "plan").
// Only when the run history proves it: a plan run was canceled by a reassignment, and every run after it
// is a plan run that never started (the one the reassignment queued, still queued or since canceled by
// the sweep's releaseEndedRuns because the task's state took no runs). The task goes back to ready on the bot it is bound to now,
// keeping its queue position and history; it has exactly one queued plan run afterwards. Each task is
// repaired in its own savepoint: a failed query or update rolls that task back, is logged, and the
// others still go on.
func repairReassignedPlans(tx *sql.Tx, now int64) error {
	rows, err := tx.Query(`SELECT t.id, t.bot_id FROM tasks t WHERE t.kind='plan' AND t.state=''
		AND EXISTS (SELECT 1 FROM runs r WHERE r.task_id=t.id AND r.kind='plan' AND r.state='canceled' AND r.cancel=1 AND r.summary LIKE '改派给 %'
			AND NOT EXISTS (SELECT 1 FROM runs l WHERE l.task_id=t.id AND l.rowid>r.rowid AND (l.kind<>'plan' OR l.started>0)))
		ORDER BY t.queue_pos, t.id`)
	if err != nil {
		// Logged, not fatal: the rest of the sweep must not stop over this repair.
		log.Printf("repair reassigned plans: list tasks: %v", err)
		return nil
	}
	type found struct{ id, bot string }
	var list []found
	for rows.Next() {
		var f found
		if err := rows.Scan(&f.id, &f.bot); err != nil {
			rows.Close()
			log.Printf("repair reassigned plans: list tasks: %v", err)
			return nil
		}
		list = append(list, f)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		log.Printf("repair reassigned plans: list tasks: %v", err)
		return nil
	}
	for _, f := range list {
		if _, err := tx.Exec("SAVEPOINT plan_repair"); err != nil {
			return err
		}
		err := repairReassignedPlan(tx, now, f.id, f.bot)
		if err == nil {
			if _, err := tx.Exec("RELEASE plan_repair"); err != nil {
				return err
			}
			log.Printf("repair reassigned plans: %s back to ready for bot %s", f.id, f.bot)
			continue
		}
		log.Printf("repair reassigned plans: %s not repaired, rolled back: %v", f.id, err)
		if _, rbErr := tx.Exec("ROLLBACK TO plan_repair"); rbErr != nil {
			return rbErr
		}
		if _, rlErr := tx.Exec("RELEASE plan_repair"); rlErr != nil {
			return rlErr
		}
	}
	return nil
}

func repairReassignedPlan(tx *sql.Tx, now int64, taskID, bot string) error {
	if bot == "" {
		return fmt.Errorf("no bot bound to the task")
	}
	var engine string
	if err := tx.QueryRow("SELECT engine FROM bots WHERE id=?", bot).Scan(&engine); err != nil {
		return fmt.Errorf("bound bot %s: %w", bot, err)
	}
	res, err := tx.Exec("UPDATE tasks SET state='ready', updated=? WHERE id=? AND kind='plan' AND state=''", now, taskID)
	if err != nil {
		return err
	}
	if n, err := res.RowsAffected(); err != nil {
		return err
	} else if n != 1 {
		return fmt.Errorf("state changed meanwhile")
	}
	var live int
	if err := tx.QueryRow("SELECT COUNT(*) FROM runs WHERE task_id=? AND state IN ('queued','running')", taskID).Scan(&live); err != nil {
		return err
	}
	if live == 0 {
		return queueRun(tx, now, taskID, "plan", bot, 1)
	}
	// The run the reassignment queued follows the current binding (a later reassignment moved it already).
	_, err = tx.Exec("UPDATE runs SET bot_id=?, engine=? WHERE task_id=? AND state='queued' AND kind='plan'", bot, engine, taskID)
	return err
}
