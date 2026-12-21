-- (v71) PM reviews a prototype before the person sees it (prototype_gate.go): '' recorded without the gate,
-- pending (held for PM), shown (went to the person), auto_back (PM sent it back on its own).
ALTER TABLE prototypes ADD COLUMN pm_gate TEXT NOT NULL DEFAULT '';
