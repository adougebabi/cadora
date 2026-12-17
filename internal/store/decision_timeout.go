package store

import (
	"database/sql"
	"errors"
	"fmt"

	"cadora/internal/model"
)

// DefaultDecisionTimeoutHours is how long a reversible PM decision waits for him before the recommended
// option is taken (ProjectSettings.DecisionTimeoutHours 0). Merges, cancellations, prototypes, rules and
// budget never time out this way: only cards PM marked reversible when asking.
const DefaultDecisionTimeoutHours = 4

// DecisionTimeoutUser is who answers a decision that timed out.
const DecisionTimeoutUser = "timeout"

// decisionTimeout is the project's decision timeout in hours (0: never).
func decisionTimeout(tx *sql.Tx, projectID string) int {
	p, err := projectTx(tx, projectID)
	if err != nil {
		return 0
	}
	switch h := p.Settings.DecisionTimeoutHours; {
	case h < 0:
		return 0
	case h == 0:
		return DefaultDecisionTimeoutHours
	default:
		return h
	}
}

func recommendedOption(opts []model.Option) *model.Option {
	for i := range opts {
		if opts[i].Recommended {
			return &opts[i]
		}
	}
	return nil
}

// AutoDecisions takes the recommended option of every open decision whose time is up, as if he had chosen
// it, and returns the messages to hand to PM so it carries the choice out and tells him. A decision he
// answered meanwhile is skipped (the answer is committed only once).
func (s *Store) AutoDecisions() ([]*model.Message, error) {
	rows, err := s.db.Query("SELECT id, options FROM decisions WHERE state='open' AND auto_at>0 AND auto_at<=? ORDER BY auto_at", s.now())
	if err != nil {
		return nil, err
	}
	type due struct{ id, option string }
	var dues []due
	for rows.Next() {
		var id, raw string
		if err := rows.Scan(&id, &raw); err != nil {
			rows.Close()
			return nil, err
		}
		var opts []model.Option
		decodeJSON(raw, &opts)
		if o := recommendedOption(opts); o != nil {
			dues = append(dues, due{id, o.ID})
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var out []*model.Message
	for _, d := range dues {
		_, reply, err := s.DecideWithReplyAs(d.id, d.option, DecisionTimeoutUser)
		if err != nil {
			if e := (*Error)(nil); errors.As(err, &e) && e.Status == 409 {
				continue // answered in the meantime
			}
			return out, fmt.Errorf("decision %s timed out: %w", d.id, err)
		}
		if reply != nil {
			out = append(out, reply)
		}
	}
	return out, nil
}
