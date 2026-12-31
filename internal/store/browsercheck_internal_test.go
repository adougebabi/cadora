package store

import (
	"testing"
)

func TestKeepBrowserResult(t *testing.T) {
	before := Detected{BrowserTried: true, BrowserError: "x"}
	now := Detected{Browser: true, Features: []string{FeatureUsecase}}
	keepBrowserResult(before, &now)
	if now.BrowserError != "x" || now.Browser || !now.BrowserTried {
		t.Errorf("a restart forgot the broken browser: %+v", now)
	}
	old := Detected{Browser: true}
	keepBrowserResult(before, &old)
	if old.BrowserError != "" {
		t.Error("a space without the self-check would stay blocked for good")
	}
}
