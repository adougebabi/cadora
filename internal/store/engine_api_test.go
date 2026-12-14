package store_test

import (
	"errors"
	"testing"

	"cadora/internal/store"
)

func apiErrCode(err error) string {
	var e *store.Error
	if errors.As(err, &e) {
		return e.Code
	}
	return ""
}

func TestCLIEngineSettingsRetired(t *testing.T) {
	s, _, _, _ := spaceSetup(t)
	choices := engineChoices(t, s)
	for _, key := range []string{"claude", "codex", "antigravity"} {
		if c, ok := choices[key]; !ok || c.API != nil {
			t.Fatalf("%s: %+v", key, c)
		}
		if _, err := s.SaveEngineAPI(key, store.EngineAPIInput{Key: "unused"}); apiErrCode(err) != "GONE" {
			t.Fatalf("%s: %v", key, err)
		}
	}
}
