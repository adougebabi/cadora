package space

import (
	"slices"
	"strings"
	"testing"
)

func TestCommandFiles(t *testing.T) {
	for _, tc := range []struct {
		command string
		want    []string
	}{
		{"sh scripts/preview.sh {{port}}", []string{"scripts/preview.sh"}},
		{`cd web && FOO=1 exec "$PWD/start.sh"`, []string{"web/start.sh"}},
		{"(cd web && node ./a.mjs); node b.mjs", []string{"b.mjs", "web/a.mjs"}},
		{`bash -c "cd web && node a.mjs"`, []string{"web/a.mjs"}},
		{"[ -f a.sh ] && . a.sh; sh b.sh 2>&1 | tee log.txt", []string{"b.sh"}},
		{"sh a.sh 2>&1 || sh b.sh\nsh c.sh > out.txt", []string{"c.sh"}},
		{"# sh a.sh\nsh b.sh", []string{"b.sh"}},
		{"rm -f old.sh; cd $DIR && sh a.sh", nil},
		{"/opt/a.sh ~/b.sh ../c.sh", nil},
	} {
		var got []string
		for _, file := range commandFiles(tc.command) {
			if strings.Contains(file, ".") {
				got = append(got, file)
			}
		}
		if !slices.Equal(got, tc.want) {
			t.Errorf("%q: got %v, want %v", tc.command, got, tc.want)
		}
	}
}

func TestUsefulError(t *testing.T) {
	for out, want := range map[string]string{
		"built, 0 errors\nsh: 1: vite: not found\nlater error": "sh: 1: vite: not found",
		"  throw err;\nError: boom":                            "Error: boom",
		"starting\nstopped":                                    "stopped",
		"":                                                     "",
	} {
		if got := usefulError(out); got != want {
			t.Errorf("%q: got %q, want %q", out, got, want)
		}
	}
}
