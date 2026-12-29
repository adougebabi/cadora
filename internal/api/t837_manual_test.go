package api

import (
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"

	"cadora/internal/cadoraissue"
	"cadora/internal/store"
)

// t837View stores a record that failed with code and returns it as the list endpoint gives it.
func t837View(t *testing.T, body, code string, reviewed bool) cadoraIssueView {
	t.Helper()
	s := t806APIStore(t)
	_, x, _, err := s.BeginCadoraIssue("p1", store.CadoraIssueInput{Kind: "bug", Area: "界面", Title: "[缺陷] 页面失败", Body: body, Fields: "{}", Repo: cadoraissue.TargetRepo, Reviewed: reviewed})
	if err != nil {
		t.Fatal(err)
	}
	if _, err = s.FailCadoraIssue("p1", x.ID, code, "原因", ""); err != nil {
		t.Fatal(err)
	}
	r := httptest.NewRequest("GET", "/", nil)
	r.SetPathValue("p", "p1")
	out, err := (&Server{Store: s}).listCadoraIssues(httptest.NewRecorder(), r, nil)
	if err != nil {
		t.Fatal(err)
	}
	return t810Items(t, out)[0]
}

func TestCadoraIssueManualLink(t *testing.T) {
	v := t837View(t, "公开的正文", "NOT_CONFIGURED", true)
	if v.State != "manual" || v.Error != "" || v.ManualTruncated || v.ManualBody != "" {
		t.Fatalf("%+v", v)
	}
	u, err := url.Parse(v.ManualURL)
	if err != nil {
		t.Fatal(err)
	}
	q := u.Query()
	if u.Host != "github.com" || u.Path != "/"+cadoraissue.TargetRepo+"/issues/new" || q.Get("title") != "[缺陷] 页面失败" || q.Has("labels") {
		t.Fatalf("link = %s", v.ManualURL)
	}
	for _, want := range []string{"公开的正文", "反馈编号：" + v.ID, "<!-- cadora-issue:" + v.ID + " -->"} {
		if !strings.Contains(q.Get("body"), want) {
			t.Errorf("body misses %q: %s", want, q.Get("body"))
		}
	}

	// A long text comes in full next to the shortened link.
	long := strings.Repeat("公开的正文", 1000)
	v = t837View(t, long, "NOT_CONFIGURED", true)
	if !v.ManualTruncated || len(v.ManualURL) > 8000 || v.ManualBody != cadoraissue.WithID(long, v.ID) {
		t.Fatalf("truncated=%v link=%d body=%d", v.ManualTruncated, len(v.ManualURL), len(v.ManualBody))
	}

	// Automatic submission that failed keeps its state and still offers the link.
	v = t837View(t, "公开的正文", "NO_PERMISSION", true)
	if v.State != "failed" || v.Error != "原因" || v.ManualURL == "" || strings.Contains(v.ManualURL, "labels=") {
		t.Fatalf("%+v", v)
	}
}

func TestCadoraIssueManualLinkNeedsReview(t *testing.T) {
	for _, c := range []struct {
		code     string
		reviewed bool
	}{{"REVIEW_UNAVAILABLE", false}, {"REVIEW_UNAVAILABLE", true}, {"CONTENT_BLOCKED", true}, {"NOT_CONFIGURED", false}} {
		v := t837View(t, strings.Repeat("公开的正文", 1000), c.code, c.reviewed)
		if v.State != "failed" || v.ManualURL != "" || v.ManualTruncated || v.ManualBody != "" {
			t.Errorf("%+v: state=%s link=%q body=%d", c, v.State, v.ManualURL, len(v.ManualBody))
		}
	}
	// The same record has a link once it is reviewed.
	if v := t837View(t, "公开的正文", "NOT_CONFIGURED", true); v.State != "manual" || v.ManualURL == "" {
		t.Errorf("reviewed: %+v", v)
	}
}
