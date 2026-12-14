#!/bin/sh
# Releases dev to main (rule merge-strategy, "dev 发版到 main"):
#   1. opens (or reuses) the pull request dev → main and lands it as a merge commit — never squash, so
#      every task commit on dev stays in main's history;
#   2. tags the merge commit on main with the version (annotated vX.Y.Z) and publishes a GitHub release;
#   3. merges main back into dev, so main is an ancestor of dev and the two branches never diverge, and
#   4. records the release (version, tag, PR, merge commit, dev head) in docs/releases.md on dev. Steps 3
#      and 4 land through a pull request too (branch release/vX.Y.Z-back, merged as a merge commit): dev's
#      branch protection requires CI on every change, admins included.
#
#   sh scripts/ship.sh v1.2.3
#
# Needs git and an authenticated gh. Runs against the remote only: the current checkout and branch are
# left alone (the back-merge is made in a temporary worktree). Safe to re-run after a failure: an open
# release PR is reused, a release whose merge already landed resumes at the tag, and a tagged release whose
# back-merge did not land resumes at the back-merge.
# Env: SHIP_REMOTE (origin), SHIP_DEV (dev), SHIP_MAIN (main), SHIP_GH (gh), SHIP_POLL (seconds between checks
# of the back-merge PR, 15), SHIP_WAIT (seconds to wait for its CI before giving up, 1800).
set -eu

REMOTE=${SHIP_REMOTE:-origin}
DEV=${SHIP_DEV:-dev}
MAIN=${SHIP_MAIN:-main}
GH=${SHIP_GH:-gh}
POLL=${SHIP_POLL:-15}
WAIT=${SHIP_WAIT:-1800}
RECORD=docs/releases.md

say() { printf 'ship: %s\n' "$*" >&2; }
die() { say "$*"; exit 1; }

VERSION=${1:-}
echo "$VERSION" | grep -Eq '^v[0-9]+\.[0-9]+\.[0-9]+$' || die "usage: sh scripts/ship.sh vX.Y.Z (got '${VERSION}')"
command -v "$GH" >/dev/null 2>&1 || die "gh is required to open and merge the release pull request"

cd "$(git rev-parse --show-toplevel)"

fetch() { git fetch --quiet --tags "$REMOTE" "+refs/heads/$DEV:refs/remotes/$REMOTE/$DEV" "+refs/heads/$MAIN:refs/remotes/$REMOTE/$MAIN"; }
fetch

SUBJECT="Release $VERSION"
tagged=false
if git ls-remote --exit-code --tags "$REMOTE" "refs/tags/$VERSION" >/dev/null 2>&1; then
  # Tagged by an earlier run. If that run stopped before main was merged back into dev, finish that;
  # otherwise the version is taken.
  merge=$(git rev-parse "refs/tags/$VERSION^{commit}")
  case "$(git log -1 --format=%s "$merge")" in "$SUBJECT (#"*) ;; *) merge= ;; esac
  if [ -z "$merge" ] || ! git merge-base --is-ancestor "$merge" "$REMOTE/$MAIN" || git merge-base --is-ancestor "$merge" "$REMOTE/$DEV"; then
    die "$VERSION is already tagged on $REMOTE; pick the next version"
  fi
  tagged=true
  pr=$(git log -1 --format=%s "$merge" | sed -n 's/.*(#\([0-9]*\))$/\1/p')
  dev_head=$(git rev-parse "$merge^2")
  say "$VERSION is tagged but $MAIN was not merged back into $DEV yet; continuing with the back-merge"
elif git rev-parse -q --verify "refs/tags/$VERSION" >/dev/null; then
  die "$VERSION exists as a local tag but not on $REMOTE; delete it (git tag -d $VERSION) or pick another version"
fi

main_head=$(git rev-parse "$REMOTE/$MAIN")

# A previous run may have merged the PR and stopped before tagging: main's head is that release's merge.
resume=false
$tagged ||
case "$(git log -1 --format=%s "$main_head")" in
  "$SUBJECT (#"*) resume=true ;;
esac

if $tagged; then
  :
elif $resume; then
  merge=$main_head
  pr=$(git log -1 --format=%s "$merge" | sed -n 's/.*(#\([0-9]*\))$/\1/p')
  dev_head=$(git rev-parse "$merge^2")
  say "the $VERSION merge already landed on $MAIN ($(git rev-parse --short "$merge")); continuing with the tag"
else
  dev_head=$(git rev-parse "$REMOTE/$DEV")
  # main must already be inside dev. If it is not, someone fixed something on main and it was never
  # merged back; releasing now would bury that in a merge on main and leave dev without it.
  if ! git merge-base --is-ancestor "$main_head" "$dev_head"; then
    say "$MAIN has commits that are not in $DEV; merge $MAIN back into $DEV first (rule: hotfixes on $MAIN go back to $DEV at once):"
    git log --oneline "$dev_head..$main_head" >&2
    exit 1
  fi
  [ "$main_head" != "$dev_head" ] || die "$DEV has nothing new since $MAIN; nothing to release"

  notes=$(git log --first-parent --no-merges --format='- %s (%h)' "$main_head..$dev_head")
  [ -n "$notes" ] || notes="- (merge commits only)"
  body=$(printf 'Release %s: %s → %s, landed as a merge commit (not squashed) and tagged %s on %s.\n\n%s\n' \
    "$VERSION" "$DEV" "$MAIN" "$VERSION" "$MAIN" "$notes")

  pr=$("$GH" pr list --base "$MAIN" --head "$DEV" --state open --json number --jq '.[0].number // empty')
  if [ -n "$pr" ]; then
    say "reusing the open pull request #$pr ($DEV → $MAIN)"
    "$GH" pr edit "$pr" --title "$SUBJECT" --body "$body" >/dev/null
  else
    url=$("$GH" pr create --base "$MAIN" --head "$DEV" --title "$SUBJECT" --body "$body")
    pr=${url##*/}
    say "opened pull request #$pr ($DEV → $MAIN)"
  fi

  # --merge: a merge commit. --match-head-commit: land exactly the dev head the notes were written from.
  if ! "$GH" pr merge "$pr" --merge --subject "$SUBJECT (#$pr)" --body "$VERSION" --match-head-commit "$dev_head"; then
    die "pull request #$pr could not be merged yet (checks, review or a newer $DEV head); fix that and run this again — it picks up the same PR"
  fi

  merge=$("$GH" pr view "$pr" --json mergeCommit --jq '.mergeCommit.oid // empty' 2>/dev/null || true)
  fetch
  [ -n "$merge" ] || merge=$(git rev-parse "$REMOTE/$MAIN")
fi

# The release must be a real merge of dev into main: two parents, the second being the released dev head.
parents=$(git rev-list --parents -n 1 "$merge" | wc -w)
[ "$parents" -eq 3 ] || die "$(git rev-parse --short "$merge") on $MAIN is not a merge commit (squash or rebase merge?); the release needs a merge commit"
[ "$(git rev-parse "$merge^2")" = "$dev_head" ] || die "the merge's second parent is not the released $DEV head $(git rev-parse --short "$dev_head")"
git merge-base --is-ancestor "$merge" "$REMOTE/$MAIN" || die "merge $(git rev-parse --short "$merge") is not on $REMOTE/$MAIN"

if ! $tagged; then
# Tag on main.
git tag -a "$VERSION" "$merge" -m "$(printf 'Release %s\n\nPR: #%s\nMerge commit: %s\nDev head: %s\n' "$VERSION" "$pr" "$merge" "$dev_head")"
git push --quiet "$REMOTE" "refs/tags/$VERSION" || { git tag -d "$VERSION" >/dev/null; die "pushing tag $VERSION was rejected"; }
say "tagged $VERSION at $(git rev-parse --short "$merge") on $MAIN"

"$GH" release create "$VERSION" --verify-tag --title "$VERSION" \
  --notes "$(git log --first-parent --no-merges --format='- %s (%h)' "$merge^1..$dev_head")" >/dev/null \
  || say "the GitHub release for $VERSION was not created (the tag and docs/releases.md still record it)"
fi

# Merge main back into dev and record the release there, through a pull request (dev requires CI, admins
# included). The branch is dev's head + a merge of main + the record commit, and the PR lands as a merge
# commit, never squashed, so main stays an ancestor of dev and dev's first-parent line still reads one
# commit per task. When another task lands on dev meanwhile, the branch is rebuilt on the new head.
BACK="release/$VERSION-back"
tmp=$(mktemp -d)
cleanup() { git worktree remove --force "$tmp/wt" >/dev/null 2>&1 || true; rm -rf "$tmp"; }
trap cleanup EXIT INT TERM
date=$(date +%Y-%m-%d)
short_merge=$(git rev-parse --short "$merge")
short_dev=$(git rev-parse --short "$dev_head")

# build_back prepares $BACK from the current dev head and pushes it; it fails when dev needs nothing.
build_back() {
  fetch
  git worktree remove --force "$tmp/wt" >/dev/null 2>&1 || true
  git worktree add --quiet --detach "$tmp/wt" "$REMOTE/$DEV"
  (
    cd "$tmp/wt"
    if ! git merge-base --is-ancestor "$merge" HEAD; then
      git merge --quiet --no-ff --no-edit -m "Merge $MAIN $VERSION back into $DEV" "$merge" || exit 1
    fi
    if [ ! -f "$RECORD" ]; then
      mkdir -p "$(dirname "$RECORD")"
      printf '%s\n' '# 发版记录' '' '由 `sh scripts/ship.sh vX.Y.Z` 自动追加：dev 到 main 的 PR 以普通合并落地，合并提交上打版本标签，再经 PR 把 main 合回 dev。' '' \
        '| 版本 | 日期 | 标签 | PR | main 上的合并提交 | 发版时 dev |' '|---|---|---|---|---|---|' > "$RECORD"
    fi
    grep -q "^| $VERSION |" "$RECORD" ||
      printf '| %s | %s | %s | #%s | %s | %s |\n' "$VERSION" "$date" "$VERSION" "$pr" "$short_merge" "$short_dev" >> "$RECORD"
    git add "$RECORD"
    git diff --cached --quiet || git commit --quiet -m "release: record $VERSION" || exit 1
  ) || die "preparing $BACK failed (merging $MAIN into $DEV or recording the release); $VERSION is tagged, fix it and run this again"
  back_head=$(git -C "$tmp/wt" rev-parse HEAD)
  [ "$back_head" != "$(git rev-parse "$REMOTE/$DEV")" ] || return 1
  git -C "$tmp/wt" push --quiet --force "$REMOTE" "HEAD:refs/heads/$BACK" || die "pushing $BACK was rejected"
}

if build_back; then
  bpr=$("$GH" pr list --base "$DEV" --head "$BACK" --state open --json number --jq '.[0].number // empty')
  if [ -z "$bpr" ]; then
    url=$("$GH" pr create --base "$DEV" --head "$BACK" --title "release: merge $MAIN $VERSION back into $DEV" \
      --body "$(printf 'Merges %s %s (%s) back into %s and records the release in %s. Opened by scripts/ship.sh; merge it as a merge commit, never squash.\n' "$MAIN" "$VERSION" "$short_merge" "$DEV" "$RECORD")")
    bpr=${url##*/}
  fi
  say "waiting for CI on #$bpr ($BACK → $DEV)"
  syncs=0 waited=0
  while :; do
    if "$GH" pr merge "$bpr" --merge --subject "release: merge $MAIN $VERSION back into $DEV (#$bpr)" --body "" \
      --match-head-commit "$back_head" >/dev/null 2>&1; then
      break
    fi
    st=$("$GH" pr view "$bpr" --json state,mergeStateStatus --jq '.state + " " + .mergeStateStatus')
    case "$st" in
      MERGED*) break ;;
      CLOSED*) die "#$bpr was closed without merging; run this again to reopen the back-merge" ;;
      *" BEHIND" | *" DIRTY")
        syncs=$((syncs + 1))
        [ "$syncs" -le 5 ] || die "$DEV kept moving; $VERSION is tagged, run this again to finish the back-merge"
        say "$DEV moved; rebuilding $BACK on the new head"
        build_back || break ;;
      *)
        bad=$("$GH" pr view "$bpr" --json statusCheckRollup --jq '[.statusCheckRollup[]? | select(.conclusion == "FAILURE" or .conclusion == "TIMED_OUT" or .conclusion == "CANCELLED" or .state == "FAILURE" or .state == "ERROR") | (.name // .context)] | join(", ")')
        [ -z "$bad" ] || die "CI failed on #$bpr ($bad); fix it, then run this again to finish the back-merge"
        [ "$waited" -lt "$WAIT" ] || die "#$bpr did not become mergeable in ${WAIT}s; $VERSION is tagged, run this again to finish the back-merge"
        sleep "$POLL"; waited=$((waited + POLL)) ;;
    esac
  done
  git push --quiet "$REMOTE" --delete "$BACK" >/dev/null 2>&1 || true
fi

fetch
git merge-base --is-ancestor "$REMOTE/$MAIN" "$REMOTE/$DEV" || die "after the release $MAIN is still not inside $DEV"
say "released $VERSION: PR #$pr, merge $short_merge on $MAIN, tag $VERSION; $MAIN is merged back into $DEV"
