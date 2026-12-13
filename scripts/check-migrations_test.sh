#!/bin/sh
# Tests scripts/check-migrations.sh against throwaway repositories. Run: sh scripts/check-migrations_test.sh
set -eu
CHECK=$(cd "$(dirname "$0")" && pwd)/check-migrations.sh
ROOT=$(mktemp -d)
trap 'rm -rf "$ROOT"' EXIT
export GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@localhost GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@localhost
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
unset GITHUB_BASE_REF GITHUB_ACTIONS || true

fail() { echo "FAIL: $*" >&2; [ -f "$ROOT/out" ] && sed 's/^/    | /' "$ROOT/out" >&2; exit 1; }
has() { grep -qF -- "$1" "$ROOT/out" || fail "$2: output lacks '$1'"; }
lacks() { ! grep -qF -- "$1" "$ROOT/out" || fail "$2: output should not contain '$1'"; }

# A repo whose dev branch has published v1, v2 and v3, plus a task branch cut from it.
fresh() {
  rm -rf "$ROOT/r"; mkdir -p "$ROOT/r/internal/store"; cd "$ROOT/r"
  git init -q -b dev .
  echo "CREATE TABLE a (id TEXT);" > internal/store/schema.sql
  echo "ALTER TABLE a ADD COLUMN b TEXT;" > internal/store/schema_v2.sql
  echo "CREATE TABLE c (id TEXT);" > internal/store/schema_v3.sql
  echo "package store" > internal/store/store.go
  git add -A; git commit -qm base
  git checkout -q -b task
}
run() { set +e; sh "$CHECK" dev > "$ROOT/out" 2>&1; code=$?; set -e; }

# C2: only new migrations pass.
fresh
echo "CREATE TABLE d (id TEXT);" > internal/store/schema_v4.sql
echo "CREATE TABLE e (id TEXT);" > internal/store/schema_v5.sql
git add -A; git commit -qm add
run; [ "$code" = 0 ] || fail "C2: new migrations only should pass (exit $code)"
has "迁移检查通过" C2; has "internal/store/schema_v4.sql" C2; has "internal/store/schema_v5.sql" C2

# Non-migration changes are ignored.
fresh
echo "// changed" >> internal/store/store.go; git commit -qam code
run; [ "$code" = 0 ] || fail "code changes should pass (exit $code)"

# C1 + C3: appending SQL to a published migration fails and names the file and the rule.
fresh
echo "CREATE TABLE task_waits (id TEXT);" >> internal/store/schema_v3.sql
git commit -qam append
run; [ "$code" = 1 ] || fail "C1: modified migration should fail (exit $code)"
has "被修改：internal/store/schema_v3.sql" C1
has "已发布迁移不能修改，请新增一个补偿迁移" C3
has "只能新增、不能修改" C3
lacks "schema_v2.sql" C1

# Uncommitted edits are caught too.
fresh
echo "-- note" >> internal/store/schema.sql
run; [ "$code" = 1 ] || fail "uncommitted change should fail (exit $code)"
has "被修改：internal/store/schema.sql" uncommitted

# C4: a new migration plus a modified one fails only for the modified file.
fresh
echo "CREATE TABLE d (id TEXT);" > internal/store/schema_v4.sql
echo "ALTER TABLE a ADD COLUMN x TEXT;" >> internal/store/schema_v2.sql
git add -A; git commit -qm mixed
run; [ "$code" = 1 ] || fail "C4: mixed change should fail (exit $code)"
has "被修改：internal/store/schema_v2.sql" C4
lacks "被修改：internal/store/schema_v4.sql" C4
lacks "被修改：internal/store/schema_v3.sql" C4
has "失败项共 1 个" C4
has "除此之外没有其他失败项" C4
has "新增（通过）internal/store/schema_v4.sql" C4
[ "$(grep -c '^被修改：' "$ROOT/out")" = 1 ] || fail "C4: exactly one file should be listed as modified"

# Content only: reordering how files are committed, touching mode or mtime does not matter.
fresh
chmod +x internal/store/schema_v2.sql; touch internal/store/schema.sql
git rm -q --cached internal/store/schema_v3.sql; git commit -qm drop-index
git add internal/store/schema_v3.sql; git commit -qm re-add
run; [ "$code" = 0 ] || fail "mode, mtime and commit order should not matter (exit $code)"

# Migrations published on dev after the branch was cut are not reported as changes on this branch.
fresh
git checkout -q dev
echo "-- later fix" >> internal/store/schema_v3.sql
echo "CREATE TABLE z (id TEXT);" > internal/store/schema_v9.sql
git add -A; git commit -qm later
git checkout -q task
run; [ "$code" = 0 ] || fail "later commits on the target should not fail this branch (exit $code)"

# Deleting or renaming a published migration fails.
fresh
git mv internal/store/schema_v3.sql internal/store/schema_v03.sql; git commit -qm rename
run; [ "$code" = 1 ] || fail "renamed migration should fail (exit $code)"
has "被删除或改名：internal/store/schema_v3.sql" rename

# GitHub annotations name the file.
fresh
echo "-- x" >> internal/store/schema_v2.sql; git commit -qam x
set +e; GITHUB_ACTIONS=true sh "$CHECK" dev > "$ROOT/out" 2>&1; set -e
has "::error file=internal/store/schema_v2.sql::" annotation

# A missing target is reported, not silently passed.
fresh
set +e; sh "$CHECK" origin/nope > "$ROOT/out" 2>&1; code=$?; set -e
[ "$code" = 2 ] || fail "missing target should exit 2 (exit $code)"
has "找不到目标分支 origin/nope" missing-target

echo "ok: check-migrations"
