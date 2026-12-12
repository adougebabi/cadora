#!/bin/sh
# Tests scripts/ship.sh against a local bare remote, with a stand-in gh that merges the release PR the way
# GitHub's "Create a merge commit" does. Run: sh scripts/ship_test.sh
set -eu
SHIP=$(cd "$(dirname "$0")" && pwd)/ship.sh
# The stand-in gh must be executable; /tmp is noexec on some machines, so fall back to ~/.cache.
ROOT=$(mktemp -d)
printf '#!/bin/sh\n' > "$ROOT/x"; chmod +x "$ROOT/x"
"$ROOT/x" 2>/dev/null || { rm -rf "$ROOT"; mkdir -p "$HOME/.cache"; ROOT=$(mktemp -d "$HOME/.cache/ship-test.XXXXXX"); }
trap 'rm -rf "$ROOT"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@localhost GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@localhost
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1

fail() { echo "FAIL: $*" >&2; exit 1; }

# Stand-in gh. State lives in $FAKE_STATE; every call is logged to $FAKE_STATE/calls.
mkdir -p "$ROOT/bin"
cat > "$ROOT/bin/gh" <<'EOF'
#!/bin/sh
set -eu
S=$FAKE_STATE
echo "gh $*" >> "$S/calls"
case "$1 $2" in
  "pr list") [ -f "$S/open" ] && cat "$S/open"; exit 0 ;;
  "pr create") n=$(( $(cat "$S/next" 2>/dev/null || echo 1) )); echo $((n + 1)) > "$S/next"; echo "$n" > "$S/open"
               echo "https://example.test/o/r/pull/$n" ;;
  "pr edit") ;;
  "pr merge")
    n=$3; shift 3; method=; subject=
    while [ $# -gt 0 ]; do
      case "$1" in --merge|--squash|--rebase) method=$1 ;; --subject) subject=$2; shift ;; esac; shift
    done
    [ "$method" = --merge ] || { echo "release PR merged with '$method'" >&2; exit 1; }
    w=$(mktemp -d); git clone -q "$FAKE_REMOTE" "$w"; cd "$w"
    git checkout -q main; git merge -q --no-ff -m "$subject" origin/dev; git push -q origin main
    git rev-parse HEAD > "$S/merged.$n"; rm -f "$S/open"
    if [ -n "${FAKE_DEV_MOVES:-}" ]; then  # another task lands on dev right after the release merge
      git checkout -q -B dev origin/dev; echo late > late.txt; git add late.txt; git commit -qm "T-99: late task"; git push -q origin dev
    fi
    rm -rf "$w" ;;
  "pr view") cat "$S/merged.$3" ;;
  "release create") ;;
  *) echo "unexpected gh $*" >&2; exit 1 ;;
esac
EOF
chmod +x "$ROOT/bin/gh"
export SHIP_GH="$ROOT/bin/gh"

# Remote with main, and dev ahead of it by two squashed task commits.
setup() {
  cd "$ROOT"; rm -rf "$ROOT/remote.git" "$ROOT/work" "$ROOT/state"; mkdir -p "$ROOT/state"
  export FAKE_REMOTE="$ROOT/remote.git" FAKE_STATE="$ROOT/state"
  git init -q --bare -b main "$FAKE_REMOTE"
  git clone -q "$FAKE_REMOTE" "$ROOT/work"; cd "$ROOT/work"
  echo base > a.txt; mkdir scripts; cp "$SHIP" scripts/; git add .; git commit -qm init; git push -q origin main
  git checkout -q -b dev; echo one > b.txt; git add .; git commit -qm "T-1: one"
  echo two > c.txt; git add .; git commit -qm "T-2: two"; git push -q origin dev
  git checkout -q main
}
ship() { (cd "$ROOT/work" && sh scripts/ship.sh "$@"); }
r() { git -C "$ROOT/work" "$@"; }

check_release() {  # $1 version, $2 released dev head
  r fetch -q --tags origin
  merge=$(r rev-parse "$1^{commit}") || fail "tag $1 missing on the remote"
  [ "$(r rev-list --parents -n1 "$merge" | wc -w)" -eq 3 ] || fail "$1 does not point at a merge commit"
  [ "$(r rev-parse "$merge^2")" = "$2" ] || fail "$1 merge's second parent is not the released dev head"
  [ "$(r cat-file -t "$1")" = tag ] || fail "$1 is not an annotated tag"
  r cat-file -p "$1" | grep -q "Merge commit: $merge" || fail "tag message lacks the merge commit"
  r merge-base --is-ancestor "$merge" origin/main || fail "$1 is not on main"
  r merge-base --is-ancestor origin/main origin/dev || fail "main is not an ancestor of dev after $1"
  r show origin/dev:docs/releases.md | grep -q "^| $1 | .* | $1 | #[0-9]* | $(r rev-parse --short "$merge") | $(r rev-parse --short "$2") |$" \
    || fail "docs/releases.md on dev lacks the $1 record"
  grep -q -- "--squash" "$FAKE_STATE/calls" && fail "squash was used"
  grep -q "gh pr create --base main --head dev" "$FAKE_STATE/calls" || fail "no dev → main PR was opened"
}

echo "== first release: merge commit, tag, record, main inside dev"
setup; dev=$(r rev-parse origin/dev)
ship v0.1.0
check_release v0.1.0 "$dev"
# dev's first-parent line still reads one commit per task, then the back-merge and the record.
[ "$(r log --first-parent --format=%s origin/dev | head -4 | tr '\n' '|')" = "release: record v0.1.0|Merge main v0.1.0 back into dev|T-2: two|T-1: one|" ] \
  || fail "dev first-parent history: $(r log --first-parent --format=%s origin/dev | tr '\n' '|')"

echo "== second release after more work; same version is refused"
r checkout -q -B dev origin/dev; echo three > d.txt; r add d.txt; r commit -qm "T-3: three"; r push -q origin dev; r checkout -q main
dev=$(r rev-parse origin/dev)
ship v0.2.0
check_release v0.2.0 "$dev"
r rev-parse -q --verify "v0.1.0^{commit}" >/dev/null && r merge-base --is-ancestor v0.1.0 v0.2.0 || fail "v0.1.0 not in v0.2.0 history"
r show origin/dev:docs/releases.md | grep -c '^| v0\.' | grep -qx 2 || fail "expected two release records"
if ship v0.2.0 2>/dev/null; then fail "re-releasing v0.2.0 succeeded"; fi

echo "== dev moves during the release: back-merge still lands, nothing lost"
setup; dev=$(r rev-parse origin/dev)
FAKE_DEV_MOVES=1 ship v1.0.0
check_release v1.0.0 "$dev"
r show origin/dev:late.txt >/dev/null || fail "the late task commit was lost from dev"

echo "== main has a hotfix not merged back: refuse before opening a PR"
setup
r checkout -q main; echo fix > hot.txt; r add hot.txt; r commit -qm "hotfix on main"; r push -q origin main
if ship v0.1.0 2>"$ROOT/err"; then fail "released while main had commits outside dev"; fi
grep -q "hotfix on main" "$ROOT/err" || fail "refusal does not list the main-only commit"
grep -q "pr create" "$FAKE_STATE/calls" 2>/dev/null && fail "a PR was opened despite the divergence"
r ls-remote --tags origin | grep -q . && fail "a tag was pushed despite the divergence"

echo "== a squash-merged release PR is rejected, no tag"
setup
sed -i 's/git merge -q --no-ff -m "$subject" origin\/dev/git merge -q --squash origin\/dev \&\& git commit -qm "$subject"/; s/\[ "$method" = --merge \] ||/true ||/' "$ROOT/bin/gh"
if ship v0.1.0 2>"$ROOT/err"; then fail "a squashed release was accepted"; fi
grep -q "not a merge commit" "$ROOT/err" || fail "squash not reported: $(cat "$ROOT/err")"
r ls-remote --tags origin | grep -q . && fail "a tag was pushed for a squashed release"

echo "ok"
