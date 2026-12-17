package space

import "testing"

func TestGlobMatchAndCommand(t *testing.T) {
	for _, c := range []struct {
		pattern, name string
		want          bool
	}{
		{"**/*_test.go", "internal/store/a_test.go", true},
		{"**/*_test.go", "a_test.go", true},
		{"**/*_test.go", "internal/store/a.go", false},
		{"web/e2e/regression/*.mjs", "web/e2e/regression/header.mjs", true},
		{"web/e2e/regression/*.mjs", "web/e2e/regression/sub/header.mjs", false},
		{"tests/**/*.sh", "tests/ui/weak.sh", true},
	} {
		if got := globMatch(c.pattern, c.name); got != c.want {
			t.Errorf("globMatch(%q, %q) = %v", c.pattern, c.name, got)
		}
	}
	got := regressionCommand("go test {dirs} && echo {files}", []string{"internal/store/a_test.go", "internal/store/b_test.go", "x_test.go"})
	if want := "go test './internal/store' '.' && echo 'internal/store/a_test.go' 'internal/store/b_test.go' 'x_test.go'"; got != want {
		t.Fatalf("command:\n%s\nwant\n%s", got, want)
	}
}
