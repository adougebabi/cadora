package cadoraissue

import (
	"context"
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"cadora/internal/model"
	"cadora/internal/store"
)

func t837Pass(context.Context, string, string, string) ([]Finding, error) { return nil, nil }

func TestSubmitWithoutCredentialIsManual(t *testing.T) {
	s := t806Store(t)
	svc := &Service{Store: s, Review: t837Pass}
	got, err := svc.Submit(context.Background(), "p", Input{Report: t806Report()})
	if err != nil || got.Result != "manual" || !got.New {
		t.Fatalf("%+v %v", got, err)
	}
	// Both ways of sending a saved record again end the same.
	again, err := svc.Submit(context.Background(), "p", Input{Report: t806Report()})
	if err != nil || again.Result != "manual" || again.New {
		t.Fatalf("again: %+v %v", again, err)
	}
	retried, err := svc.Retry(context.Background(), "p", got.Issue.ID)
	if err != nil || retried.Result != "manual" {
		t.Fatalf("retry: %+v %v", retried, err)
	}
	xs, err := s.ListCadoraIssues("p")
	if err != nil || len(xs) != 1 {
		t.Fatalf("%+v %v", xs, err)
	}
	if x := xs[0]; x.State != "failed" || x.ErrorCode != "NOT_CONFIGURED" || x.Error != "还没有连接 GitHub" {
		t.Fatalf("stored: %+v", x)
	}
	if x := Present(xs[0]); x.State != "manual" || x.Error != "" {
		t.Fatalf("public: %+v", x)
	}
}

func TestPresent(t *testing.T) {
	for _, c := range []struct {
		state, code string
		reviewed    bool
		want, err   string
	}{
		{"failed", "NOT_CONFIGURED", true, "manual", ""},
		{"failed", "REAUTH_REQUIRED", true, "manual", "原因"},
		{"failed", "NOT_CONFIGURED", false, "failed", "原因"},
		{"failed", "UNREACHABLE", true, "failed", "原因"},
		{"failed", "REVIEW_UNAVAILABLE", true, "failed", "原因"},
		{"submitting", "NOT_CONFIGURED", true, "submitting", "原因"},
	} {
		x := Present(model.CadoraIssue{State: c.state, ErrorCode: c.code, Reviewed: c.reviewed, Error: "原因"})
		if x.State != c.want || x.Error != c.err {
			t.Errorf("%+v: got %s %q", c, x.State, x.Error)
		}
	}
}

// An issue submitted by hand is found by its hidden marker once a credential is there, and not made twice.
func TestRetryLinksManuallySubmitted(t *testing.T) {
	for _, way := range []string{"retry", "submit"} {
		t.Run(way, func(t *testing.T) {
			s := t806Store(t)
			svc := &Service{Store: s, Review: t837Pass}
			saved, err := svc.Submit(context.Background(), "p", Input{Report: t806Report()})
			if err != nil || saved.Result != "manual" {
				t.Fatalf("%+v %v", saved, err)
			}
			manual := Manual(*saved.Issue)
			if manual == nil {
				t.Fatal("no manual link")
			}
			since := ""
			srv := t806Server(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Method != "GET" {
					t.Errorf("created again: %s", r.Method)
					return
				}
				since = r.URL.Query().Get("since")
				_ = json.NewEncoder(w).Encode([]map[string]any{{"number": 9, "body": manual.Body, "html_url": "https://github.com/adougebabi/cadora/issues/9", "state": "open"}})
			})
			svc.BaseURL = srv.URL
			if err := s.ConnectCadoraIssueAuth(store.CadoraIssueAuth{AccessToken: "token"}); err != nil {
				t.Fatal(err)
			}
			svc.Auth = &Auth{Store: s}
			var got *Result
			if way == "retry" {
				got, err = svc.Retry(context.Background(), "p", saved.Issue.ID)
			} else {
				got, err = svc.Submit(context.Background(), "p", Input{Report: t806Report()})
			}
			if err != nil || got.Issue == nil || got.Issue.State != "submitted" || got.Issue.IssueNumber != 9 || got.Issue.ID != saved.Issue.ID {
				t.Fatalf("%+v %v", got, err)
			}
			if want := time.UnixMilli(saved.Issue.Created).Add(-24 * time.Hour).UTC().Format(time.RFC3339); since != want {
				t.Fatalf("since = %q, want %q", since, want)
			}
		})
	}
}
