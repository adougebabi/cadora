package space

import (
	"os"
	"path/filepath"
	"testing"
)

func TestReadPlanDraftPreservesInvalidJSON(t *testing.T) {
	out := t.TempDir()
	const raw = "{\n  \"tasks\": ["
	if err := os.WriteFile(filepath.Join(out, "plan.json"), []byte(raw), 0o600); err != nil {
		t.Fatal(err)
	}
	draft, err := readPlanDraft(out)
	if err != nil || string(draft) != raw {
		t.Fatalf("draft = %q, %v", draft, err)
	}
}
