package space

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"path/filepath"

	"cadora/internal/flow"
	"cadora/internal/model"
)

// Checks already passed on this code (2026-12-23: checks are the second longest verify phase, 4.3 min on
// average). The same task commit is often verified again without a new commit: PM fixed a criterion, the
// environment broke, a retry. A recipe or task check that passed on a commit, with the same recipe and the
// same check, passes again: its result is kept per (commit, recipe, check) and reused. Only passes are kept;
// a failure is always run again. Regression tests and the AI verify bot are not cached.

func (n *Node) passedChecks() *baselineCache {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.passed == nil {
		n.passed = loadBaselineCache(filepath.Join(n.Dir, "space", "passed-checks.json"))
	}
	return n.passed
}

func passedKey(head string, r *Recipe, c model.Check) string {
	def, _ := json.Marshal(c)
	h := sha256.New()
	h.Write([]byte("passed\x00" + head + "\x00"))
	if r != nil {
		h.Write(r.raw)
	}
	h.Write(def)
	return hex.EncodeToString(h.Sum(nil))[:24]
}

// cachedPass is the result of c when it already passed on head.
func (n *Node) cachedPass(head string, r *Recipe, c model.Check) (flow.CheckResult, bool) {
	if head == "" {
		return flow.CheckResult{}, false
	}
	if v, ok := n.passedChecks().get(passedKey(head, r, c)); !ok || v != "pass" {
		return flow.CheckResult{}, false
	}
	return flow.CheckResult{ID: c.ID, Status: "pass", Criteria: c.Criteria, Summary: "这份代码（" + head[:min(7, len(head))] + "）上次验收已通过，沿用"}, true
}

func (n *Node) rememberPass(head string, r *Recipe, c model.Check, res flow.CheckResult) {
	if head != "" && res.Status == "pass" {
		n.passedChecks().put(passedKey(head, r, c), "pass")
	}
}
