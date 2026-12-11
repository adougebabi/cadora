package onboard

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"cadora/internal/engine"
)

func TestEngineExamplesValid(t *testing.T) {
	keys := []string{}
	// Nothing that looks like a credential, or a placeholder someone could take for one.
	secret := regexp.MustCompile(`(?i)api[_-]?key|token|secret|password|\bsk-|your[_-]|<[a-z_-]+>|\$\{?[A-Z_]*(KEY|TOKEN)`)
	for _, ex := range EngineExamples {
		d := ex
		if err := d.Check(); err != nil {
			t.Errorf("%s: %v", ex.Key, err)
		}
		if d.Binary != ex.Key {
			t.Errorf("%s: needs binary %q", ex.Key, d.Binary)
		}
		if secret.MatchString(ex.Command) {
			t.Errorf("%s: command carries a credential placeholder: %s", ex.Key, ex.Command)
		}
		keys = append(keys, ex.Key)
	}
	if !slices.Equal(keys, []string{"gemini", "qwen", "aider"}) {
		t.Fatalf("examples = %v", keys)
	}
}

// Settings shows exactly these examples, character for character.
func TestEngineExamplesMatchSettings(t *testing.T) {
	b, err := os.ReadFile("../../web/src/pages/settings.tsx")
	if err != nil {
		t.Fatal(err)
	}
	src := string(b)
	start := strings.Index(src, "const examples: CustomEngine[] = [")
	end := strings.Index(src[start:], "\n]\n")
	if start < 0 || end < 0 {
		t.Fatal("examples list not found in settings.tsx")
	}
	block := src[start : start+end]
	if got := strings.Count(block, "key: '"); got != len(EngineExamples) {
		t.Errorf("settings has %d examples, want %d", got, len(EngineExamples))
	}
	for _, ex := range EngineExamples {
		at := strings.Index(block, "key: '"+ex.Key+"'")
		if at < 0 {
			t.Errorf("settings.tsx does not offer %s", ex.Key)
			continue
		}
		obj := block[at:]
		obj = obj[:strings.Index(obj, " }")] // placeholders like {prompt} have no space before the brace
		if !strings.Contains(obj, "command: '"+ex.Command+"'") {
			t.Errorf("settings.tsx offers %s with another command than %q:\n%s", ex.Key, ex.Command, obj)
		}
		if ex.QuotaText != "" && !strings.Contains(obj, "quotaText: '"+ex.QuotaText+"'") || ex.QuotaText == "" && strings.Contains(obj, "quotaText") {
			t.Errorf("settings.tsx offers %s with another quota text than %q:\n%s", ex.Key, ex.QuotaText, obj)
		}
	}
}

// Each example, run through the custom engine, hands its CLI the brief the way that CLI reads it headless
// (stand-ins check the arguments and stdin), and a stand-in's failure is reported as a failed run.
func TestEngineExamplesArguments(t *testing.T) {
	dir := binDir(t)
	// Each stand-in fails unless it was called exactly as the real CLI needs; then it edits the worktree.
	writeScript(t, dir, "gemini", `[ "$1 $2 $3" = "--yolo --skip-trust -p" ] && [ "$4" = "$TASK_PROMPT" ] && [ $# -eq 4 ] || { echo "bad args: $*" >&2; exit 2; }
[ -z "$(cat)" ] || { echo "stdin not empty" >&2; exit 2; }
echo gemini > out.txt
`)
	writeScript(t, dir, "qwen", `[ "$1" = "--yolo" ] && [ "$2" = "$TASK_PROMPT" ] && [ $# -eq 2 ] || { echo "bad args: $*" >&2; exit 2; }
[ -z "$(cat)" ] || { echo "stdin not empty" >&2; exit 2; }
echo qwen > out.txt
`)
	writeScript(t, dir, "aider", `for a; do last=$a; done
[ "$1" = "--yes-always" ] && [ "$(cat "$last")" = "$TASK_PROMPT" ] || { echo "bad args: $*" >&2; exit 2; }
case " $* " in *" --no-auto-commits "*) ;; *) echo "would commit" >&2; exit 2;; esac
mkdir .aider.tags.cache.v4
echo aider > out.txt
`)
	prompt := "fix the bug; don't touch $HOME or `ls`"
	for _, ex := range EngineExamples {
		work := filepath.Join(t.TempDir(), "work")
		os.Mkdir(work, 0o755)
		res, err := engine.Custom{Def: ex}.Run(context.Background(), engine.Invocation{Dir: work, Prompt: prompt}, make(chan engine.Event, 64))
		if err != nil || !res.OK {
			t.Errorf("%s: res=%+v err=%v", ex.Key, res, err)
			continue
		}
		if b, _ := os.ReadFile(filepath.Join(work, "out.txt")); strings.TrimSpace(string(b)) != ex.Key {
			t.Errorf("%s: out.txt = %q", ex.Key, b)
		}
		if left, _ := os.ReadDir(work); len(left) != 1 {
			t.Errorf("%s left files behind: %v", ex.Key, left)
		}
	}
}

// TestEngineExamplesLive runs every example with the real CLI on a fresh git worktree. It needs the CLIs
// on PATH and their keys (or a stand-in API) in the environment, so it only runs with CADORA_LIVE_ENGINES=1.
// The brief asks for hello.txt; the run must succeed and leave only that file behind (aider stages it).
func TestEngineExamplesLive(t *testing.T) {
	if os.Getenv("CADORA_LIVE_ENGINES") != "1" {
		t.Skip("set CADORA_LIVE_ENGINES=1 to run the examples against the real CLIs")
	}
	for _, ex := range EngineExamples {
		t.Run(ex.Key, func(t *testing.T) {
			if _, err := exec.LookPath(ex.Key); err != nil {
				t.Fatalf("%s is not installed", ex.Key)
			}
			work := filepath.Join(t.TempDir(), "work")
			os.Mkdir(work, 0o755)
			for _, args := range [][]string{{"init", "-q"}, {"commit", "-q", "--allow-empty", "-m", "init"}} {
				cmd := exec.Command("git", args...)
				cmd.Dir = work
				cmd.Env = append(os.Environ(), "GIT_AUTHOR_NAME=t", "GIT_AUTHOR_EMAIL=t@t", "GIT_COMMITTER_NAME=t", "GIT_COMMITTER_EMAIL=t@t")
				if out, err := cmd.CombinedOutput(); err != nil {
					t.Fatalf("git %v: %v %s", args, err, out)
				}
			}
			events := make(chan engine.Event, 1024)
			go func() {
				for e := range events {
					t.Logf("%s | %+v", ex.Key, e)
				}
			}()
			res, err := engine.Custom{Def: ex}.Run(context.Background(), engine.Invocation{Dir: work, Prompt: "Create a file hello.txt in the current directory."}, events)
			if err != nil || !res.OK {
				t.Fatalf("res=%+v err=%v", res, err)
			}
			cmd := exec.Command("git", "status", "--porcelain", "--untracked-files=all")
			cmd.Dir = work
			out, _ := cmd.Output()
			// aider stages the files it creates (without committing them); the others leave them untracked.
			if got := strings.TrimSpace(string(out)); got != "?? hello.txt" && got != "A  hello.txt" && got != "AM hello.txt" {
				t.Fatalf("worktree after the run:\n%s", got)
			}
			t.Logf("%s: %s", ex.Key, res.Summary)
		})
	}
}
