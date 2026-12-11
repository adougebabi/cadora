package space

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"testing"
)

func TestRecipeHasPreviewService(t *testing.T) {
	cases := []struct {
		name string
		yaml string
		want bool
	}{
		{
			name: "with preview service",
			yaml: "services:\n  - name: web\n    start: pnpm dev --port {{port}}\n    health: /\n",
			want: true,
		},
		{
			name: "checks only without services",
			yaml: "checks:\n  - id: unit\n    run: go test ./...\n",
			want: false,
		},
		{
			name: "service with blank start",
			yaml: "services:\n  - name: web\n    start: \"   \"\n",
			want: false,
		},
		{
			name: "invalid yaml",
			yaml: "services: [unclosed",
			want: false,
		},
	}
	for _, tc := range cases {
		if got := recipeHasPreviewService([]byte(tc.yaml)); got != tc.want {
			t.Errorf("%s: got %v, want %v", tc.name, got, tc.want)
		}
	}
}

func TestLookAtRepoVerifyRecipePreviewService(t *testing.T) {
	tmp := t.TempDir()
	runGit := func(dir string, args ...string) {
		t.Helper()
		cmd := exec.Command("git", args...)
		cmd.Dir = dir
		cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
		if out, err := cmd.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	repo := filepath.Join(tmp, "repo")
	runGit(tmp, "init", "-q", "-b", "main", repo)
	os.WriteFile(filepath.Join(repo, "README.md"), []byte("hi\n"), 0o644)
	runGit(repo, "add", ".")
	runGit(repo, "commit", "-q", "-m", "no recipe")

	f := lookAtRepo(context.Background(), repo, "main")
	if f.VerifyRecipe || f.PreviewService {
		t.Fatalf("no recipe: got %+v", f)
	}

	os.MkdirAll(filepath.Join(repo, ".cadora", "recipes"), 0o755)
	os.WriteFile(filepath.Join(repo, ".cadora", "recipes", "verify.yaml"), []byte("checks:\n  - id: test\n    run: go test ./...\n"), 0o644)
	runGit(repo, "add", ".")
	runGit(repo, "commit", "-q", "-m", "checks only")

	f = lookAtRepo(context.Background(), repo, "main")
	if !f.VerifyRecipe || f.PreviewService {
		t.Fatalf("checks only: got %+v", f)
	}

	os.WriteFile(filepath.Join(repo, ".cadora", "recipes", "verify.yaml"), []byte("services:\n  - name: web\n    start: npm run preview -- --port {{port}}\n"), 0o644)
	runGit(repo, "add", ".")
	runGit(repo, "commit", "-q", "-m", "with service")

	f = lookAtRepo(context.Background(), repo, "main")
	if !f.VerifyRecipe || !f.PreviewService {
		t.Fatalf("with preview service: got %+v", f)
	}
}
