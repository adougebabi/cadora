package ghissue

import (
	"strings"
	"testing"
)

func TestParseGitHubRepo(t *testing.T) {
	cases := []struct {
		raw  string
		want string
		ok   bool
	}{
		{"adougebabi/cadora", "adougebabi/cadora", true},
		{"adougebabi/cadora.git", "adougebabi/cadora", true},
		{"git@github.com:owner/repo.git", "owner/repo", true},
		{"git@github.com:owner/repo", "owner/repo", true},
		{"ssh://git@github.com/owner/repo.git", "owner/repo", true},
		{"https://github.com/owner/repo.git", "owner/repo", true},
		{"https://github.com/owner/repo/", "owner/repo", true},
		{"git@gitlab.com:owner/repo.git", "", false},
		{"/tmp/local-repo", "", false},
		{"", "", false},
	}
	for _, tc := range cases {
		got, ok := ParseGitHubRepo(tc.raw)
		if got != tc.want || ok != tc.ok {
			t.Errorf("ParseGitHubRepo(%q) = (%q, %v), want (%q, %v)", tc.raw, got, ok, tc.want, tc.ok)
		}
	}
}

func TestManualURLNormalizesRemotes(t *testing.T) {
	sshURL, _ := ManualURL("git@github.com:owner/repo.git", "t", "b", nil)
	if !strings.HasPrefix(sshURL, "https://github.com/owner/repo/issues/new?") {
		t.Fatalf("ssh remote produced %q", sshURL)
	}
	httpsURL, _ := ManualURL("https://github.com/owner/repo.git", "t", "b", nil)
	if !strings.HasPrefix(httpsURL, "https://github.com/owner/repo/issues/new?") {
		t.Fatalf("https remote produced %q", httpsURL)
	}
	fallbackURL, _ := ManualURL("git@host:owner/repo.git", "t", "b", nil)
	if !strings.HasPrefix(fallbackURL, "https://github.com/"+defaultManualRepo+"/issues/new?") {
		t.Fatalf("unparseable remote produced %q", fallbackURL)
	}
}
