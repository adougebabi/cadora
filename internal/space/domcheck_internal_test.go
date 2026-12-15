package space

import (
	"strings"
	"testing"
)

func TestDomCheck(t *testing.T) {
	img := func(w int, before bool, nested []string, ox int) visualImage {
		return visualImage{Width: w, Before: before, Audit: &domAudit{Nested: nested, OverflowX: ox}}
	}
	double := []string{"div.overflow-y-auto 在 main 里也能滚"}
	for name, tc := range map[string]struct {
		images []visualImage
		status string
		says   string
	}{
		"new double scrollbar":    {[]visualImage{img(390, true, nil, 0), img(390, false, double, 0)}, "fail", "双滚动条"},
		"new horizontal overflow": {[]visualImage{img(390, true, nil, 2), img(390, false, nil, 40)}, "fail", "横向溢出 40px"},
		"already there before":    {[]visualImage{img(1280, true, double, 0), img(1280, false, double, 0)}, "baseline_fail", "改动前就有"},
		"only after, cannot tell": {[]visualImage{img(375, false, double, 0)}, "skip", "分不清"},
		"clean":                   {[]visualImage{img(375, true, nil, 0), img(375, false, nil, 3)}, "pass", "没有新出现"},
	} {
		r := domCheck([]visualTarget{{Page: "/p/demo/settings", Images: tc.images}})
		if r == nil || r.ID != "ui-dom" || r.Status != tc.status || !strings.Contains(r.Summary, tc.says) {
			t.Errorf("%s: %+v", name, r)
		}
	}
	if r := domCheck([]visualTarget{{Page: "/", Images: []visualImage{{Width: 375}}}}); r != nil {
		t.Errorf("no DOM check data, no result: %+v", r)
	}
}
