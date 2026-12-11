package onboard

import (
	"context"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestRepoHost(t *testing.T) {
	cases := map[string]string{
		"https://github.com/you/app.git":          "github.com",
		"https://git.example.com:8443/team/app":   "git.example.com",
		"https://user:token@GHE.Corp.Example/a/b": "ghe.corp.example",
		"http://git.internal/team/app.git":        "git.internal",
		"ssh://git@git.example.com:2222/team/app": "git.example.com",
		"git@git.example.com:team/app.git":        "git.example.com",
		"git@github.com:you/app.git":              "github.com",
		"deploy@ghe.corp.example:team/app":        "ghe.corp.example",
		"git.example.com:team/app.git":            "git.example.com",
		"git@[::1]:team/app.git":                  "::1",
		"  git@ghe.corp.example:team/app.git\n":   "ghe.corp.example",
		"/srv/git/app.git":                        "",
		"./relative/app.git":                      "",
		"file:///srv/git/app.git":                 "",
		"":                                        "",
	}
	for in, want := range cases {
		if got := RepoHost(in); got != want {
			t.Errorf("RepoHost(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestGHEnv(t *testing.T) {
	if env := GHEnv("ghe.corp.example"); !slices.Contains(env, "GH_HOST=ghe.corp.example") {
		t.Fatalf("GH_HOST missing from %v", env)
	}
	t.Setenv("GH_HOST", "")
	for _, kv := range GHEnv("") {
		if strings.HasPrefix(kv, "GH_HOST=") && kv != "GH_HOST=" {
			t.Fatalf("an unknown host must not set GH_HOST: %v", kv)
		}
	}
}

// gh talks to the repository's own host, for https and ssh addresses alike — never a hard-coded github.com.
func TestCheckGHUsesRepoHost(t *testing.T) {
	dir := binDir(t)
	log := filepath.Join(t.TempDir(), "gh.log")
	writeScript(t, dir, "gh", "echo \"GH_HOST=$GH_HOST ARGS=$*\" >> "+log+"\n")
	t.Setenv("GH_HOST", "")
	for repo, host := range map[string]string{
		"https://git.example.com/team/app.git":   "git.example.com",
		"git@git.example.com:team/app.git":       "git.example.com",
		"ssh://git@ghe.corp.example:22/team/app": "ghe.corp.example",
		"git@github.com:you/app.git":             "github.com",
	} {
		os.Remove(log)
		if it := CheckGH(context.Background(), repo); !it.OK {
			t.Fatalf("%s: %+v", repo, it)
		}
		b, _ := os.ReadFile(log)
		if got, want := strings.TrimSpace(string(b)), "GH_HOST="+host+" ARGS=auth status --hostname "+host; got != want {
			t.Errorf("%s: gh ran as %q, want %q", repo, got, want)
		}
		os.Remove(log)
		if out, err := GHCommand(context.Background(), repo, "pr", "merge", "b").CombinedOutput(); err != nil {
			t.Fatalf("%s: %v %s", repo, err, out)
		}
		b, _ = os.ReadFile(log)
		if got, want := strings.TrimSpace(string(b)), "GH_HOST="+host+" ARGS=pr merge b"; got != want {
			t.Errorf("%s: gh ran as %q, want %q", repo, got, want)
		}
	}
}

func TestCheckGHReportsFailure(t *testing.T) {
	dir := binDir(t)
	writeScript(t, dir, "gh", "echo 'You are not logged into any GitHub hosts.' >&2\nexit 1\n")
	it := CheckGH(context.Background(), "git@git.example.com:team/app.git")
	if it.OK || !strings.Contains(it.Detail, "not logged") {
		t.Fatalf("%+v", it)
	}
}
