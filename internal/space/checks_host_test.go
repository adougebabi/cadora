package space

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
		"git.example.com:team/app.git":            "git.example.com",
		"  git@ghe.corp.example:team/app.git\n":   "ghe.corp.example",
		"/srv/git/app.git":                        "",
		"./relative/app.git":                      "",
		"file:///srv/git/app.git":                 "",
		"":                                        "",
	}
	for in, want := range cases {
		if got := repoHost(in); got != want {
			t.Errorf("repoHost(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestGHEnvSetsHost(t *testing.T) {
	if env := ghEnv("ghe.corp.example"); !slices.Contains(env, "GH_HOST=ghe.corp.example") {
		t.Fatalf("GH_HOST missing from %v", env)
	}
	t.Setenv("GH_HOST", "")
	for _, kv := range ghEnv("") {
		if kv != "GH_HOST=" && len(kv) > 8 && kv[:8] == "GH_HOST=" {
			t.Fatalf("an unknown host must not set GH_HOST: %v", kv)
		}
	}
}

// checkGH talks to the repository's own host, for https and ssh addresses alike.
func TestCheckGHUsesRepoHost(t *testing.T) {
	dir := t.TempDir()
	log := filepath.Join(dir, "gh.log")
	script := "#!/bin/sh\necho \"GH_HOST=$GH_HOST ARGS=$*\" >> " + log + "\n"
	if err := os.WriteFile(filepath.Join(dir, "gh"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", dir+string(os.PathListSeparator)+os.Getenv("PATH"))
	t.Setenv("GH_HOST", "")
	for _, repo := range []string{"https://git.example.com/team/app.git", "git@git.example.com:team/app.git"} {
		os.Remove(log)
		if it := checkGH(context.Background(), repo); !it.OK {
			t.Fatalf("%s: %+v", repo, it)
		}
		b, _ := os.ReadFile(log)
		if got, want := strings.TrimSpace(string(b)), "GH_HOST=git.example.com ARGS=auth status --hostname git.example.com"; got != want {
			t.Fatalf("%s: gh ran as %q, want %q", repo, got, want)
		}
	}
}
