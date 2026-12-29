package api

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"cadora/internal/brand"
	"cadora/internal/cadoraissue"
)

func TestGitHubAppClientIDDefault(t *testing.T) {
	t.Setenv("CADORA_GITHUB_APP_CLIENT_ID", "")
	s := t806APIStore(t)
	auth := cadoraissue.NewGitHubAuth(s)
	if auth.Device.ClientID != brand.GitHubAppClientID {
		t.Fatalf("Client ID = %q, want build default %q", auth.Device.ClientID, brand.GitHubAppClientID)
	}
	h, session := t840Handler(t, s, auth)
	settings := t840Read(t, t840Request(h, http.MethodGet, t840Settings, session, true), http.StatusOK)
	if settings.Mode != "manual" || settings.Auth.State != "none" || settings.Auth.Available != (strings.TrimSpace(brand.GitHubAppClientID) != "") {
		t.Fatalf("unexpected default feedback settings: %+v", settings)
	}
}

func TestGitHubFeedbackUsesAuthorizedAccount(t *testing.T) {
	const (
		clientID   = "feedback-test-client"
		login      = "feedback-contributor"
		access     = "private-access"
		issuesURL  = "https://github.com/adougebabi/cadora/issues/42"
		issuesPath = "/repos/adougebabi/cadora/issues"
	)
	s := t806APIStore(t)
	var creates atomic.Int32
	type githubUser struct {
		Login string `json:"login"`
	}
	type createdIssue struct {
		Number int        `json:"number"`
		URL    string     `json:"html_url"`
		State  string     `json:"state"`
		User   githubUser `json:"user"`
	}
	created := make(chan createdIssue, 1)
	accounts := map[string]githubUser{"Bearer " + access: {Login: login}}
	gh := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		user := accounts[r.Header.Get("Authorization")]
		switch r.Method + " " + r.URL.Path {
		case "POST /login/device/code":
			if r.FormValue("client_id") != clientID {
				t.Error("device flow did not use the configured test Client ID")
				http.Error(w, "invalid client", http.StatusBadRequest)
				return
			}
			fmt.Fprint(w, `{"device_code":"private-device","user_code":"ABCD-1234","verification_uri":"https://github.com/login/device","expires_in":900,"interval":1}`)
		case "POST /login/oauth/access_token":
			if r.FormValue("client_id") != clientID || r.FormValue("device_code") != "private-device" || r.FormValue("repository_id") != "1491056183" {
				t.Error("device exchange did not use the test Client ID, device code and target repository ID")
				http.Error(w, "invalid device exchange", http.StatusBadRequest)
				return
			}
			fmt.Fprintf(w, `{"access_token":%q,"refresh_token":"private-refresh","expires_in":28800,"refresh_token_expires_in":15897600}`, access)
		case "GET /user":
			if user.Login == "" {
				http.Error(w, "device authorization required", http.StatusUnauthorized)
				return
			}
			_ = json.NewEncoder(w).Encode(user)
		case "POST " + issuesPath:
			creates.Add(1)
			if user.Login == "" {
				t.Error("issue creation did not use the access token from the device flow")
				http.Error(w, "device authorization required", http.StatusUnauthorized)
				return
			}
			var payload struct {
				Title  string   `json:"title"`
				Body   string   `json:"body"`
				Labels []string `json:"labels"`
			}
			// GitHub attributes the issue to the authenticated user and returns user.login.
			decoder := json.NewDecoder(r.Body)
			decoder.DisallowUnknownFields()
			if err := decoder.Decode(&payload); err != nil {
				t.Errorf("invalid GitHub create payload: %v", err)
				http.Error(w, "invalid issue", http.StatusUnprocessableEntity)
				return
			}
			if !strings.Contains(payload.Title, "反馈表单无法打开") || !strings.Contains(payload.Body, "<!-- cadora-issue:") {
				t.Errorf("unexpected issue content: %+v", payload)
			}
			issue := createdIssue{Number: 42, URL: issuesURL, State: "open", User: user}
			select {
			case created <- issue:
			default:
				t.Error("unexpected duplicate issue creation")
			}
			w.WriteHeader(http.StatusCreated)
			_ = json.NewEncoder(w).Encode(issue)
		default:
			t.Errorf("unexpected GitHub request %s %s", r.Method, r.URL.Path)
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(gh.Close)
	t.Setenv("CADORA_GITHUB_APP_CLIENT_ID", clientID)
	t.Setenv("CADORA_GITHUB_WEB_URL", gh.URL)
	t.Setenv("CADORA_GITHUB_API_URL", gh.URL)

	auth := cadoraissue.NewGitHubAuth(s)
	t.Cleanup(auth.Cancel)
	h, session := t840Handler(t, s, auth)
	call := func(method, path string) t840Response {
		return t840Read(t, t840Request(h, method, path, session, true), http.StatusOK)
	}
	if settings := call(http.MethodGet, t840Settings); !settings.Auth.Available || settings.Auth.State != "none" {
		t.Fatalf("test Client ID did not enable authorization: %+v", settings)
	}
	if pending := call(http.MethodPost, t840Connect); pending.Auth.State != "pending" {
		t.Fatalf("device flow did not start: %+v", pending)
	}

	settings := call(http.MethodGet, t840Settings)
	for deadline := time.Now().Add(5 * time.Second); settings.Auth.State == "pending" && time.Now().Before(deadline); {
		time.Sleep(20 * time.Millisecond)
		settings = call(http.MethodGet, t840Settings)
	}
	if settings.Auth.State != "connected" || settings.Mode != "github" || settings.Auth.Login != login {
		t.Fatalf("device flow did not connect the expected account: %+v", settings)
	}

	svc := &cadoraissue.Service{
		Store: s, Auth: auth, BaseURL: auth.APIBaseURL,
		Review: func(context.Context, string, string, string) ([]cadoraissue.Finding, error) {
			return nil, nil
		},
	}
	got, err := svc.Submit(context.Background(), "p1", cadoraissue.Input{Report: cadoraissue.Report{
		Kind: cadoraissue.KindBug, Area: cadoraissue.AreaUI, Title: "反馈表单无法打开",
		Scene: "填写反馈表单", Symptom: "无法打开", Impact: "无法填写", Steps: "点击反馈按钮", Expected: "打开反馈表单",
	}})
	if err != nil || got == nil || got.Result != "created" || got.Issue == nil || got.Issue.IssueNumber != 42 || got.Issue.IssueURL != issuesURL {
		t.Fatalf("feedback did not become a GitHub issue: %+v, error: %v", got, err)
	}
	if n := creates.Load(); n != 1 {
		t.Fatalf("issue creation calls = %d, want 1", n)
	}
	select {
	case issue := <-created:
		if issue.User.Login != settings.Auth.Login {
			t.Fatalf("created issue user.login = %q, want %q", issue.User.Login, settings.Auth.Login)
		}
	default:
		t.Fatal("GitHub stub did not create an issue")
	}
}
