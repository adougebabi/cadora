package store

import "testing"

// Spend is split by purpose from the usage ledger; coordination (PM and fixes) rising is a signal.
func TestRetroSpendAndCoordinationSignal(t *testing.T) {
	f := newRetroFix(t)
	task := f.task("开发", nil, nil, -30)
	inv := f.run(task, -20, 0)
	f.exec("UPDATE runs SET kind='investigate' WHERE id=?", inv)
	ledger := func(kind, run string, cost float64, tokens int, h int) {
		f.exec(`INSERT INTO usage_ledger(project_id,run_id,kind,tokens_in,tokens_out,cost,day,at) VALUES('demo',?,?,?,0,?,'d',?)`, run, kind, tokens, cost, f.at(h))
	}
	ledger("run", "R-x1", 6, 600, -29) // the dev run f.task made
	ledger("run", inv, 2, 200, -20)
	ledger("pm", "", 2, 300, -10)
	ledger("pm", "", 1, 100, -24*10) // the week before: only PM

	d, err := f.s.Retro("demo", f.at(-24*7), f.at(1))
	if err != nil {
		t.Fatal(err)
	}
	if d.Spend["work"].Cost != 6 || d.Spend["fix"].Cost != 2 || d.Spend["pm"].Cost != 2 || d.Spend["pm"].Tokens != 300 {
		t.Fatalf("spend: %+v", d.Spend)
	}
	if got := coordinationShare(d); got != 40 {
		t.Fatalf("coordination share = %v, want 40", got)
	}
	before := &RetroDigest{Spend: map[string]RetroSpend{"work": {Cost: 9}, "pm": {Cost: 1}}}
	var found bool
	for _, sig := range retroSignals(signalInput{d: d}, signalInput{d: before}) {
		found = found || sig.Key == "coordination_cost" && sig.Now == 40 && sig.Before == 10
	}
	if !found {
		t.Fatal("coordination share rising from 10% to 40% is not raised")
	}
}
