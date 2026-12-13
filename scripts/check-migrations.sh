#!/bin/sh
# Published migrations are frozen: a migration file that already exists on the target branch must keep its exact
# content. New migration files pass. Files are matched by path and compared by content only (git blob hash), so the
# order git lists them in, file modes and timestamps do not matter.
#   sh scripts/check-migrations.sh [target-ref]
# target-ref defaults to origin/$GITHUB_BASE_REF in pull request CI, otherwise origin/dev.
# The working tree is checked against the merge base with the target, so commits that landed on the target after
# this branch was cut are not mistaken for changes made here.
# MIGRATIONS overrides which files count as migrations (space-separated shell patterns, relative to the repo root).
set -euf  # -f: migration patterns are matched with case, never expanded against the filesystem

patterns=${MIGRATIONS:-"internal/store/schema.sql internal/store/schema_v*.sql"}
if [ $# -gt 0 ]; then
  target=$1
elif [ -n "${GITHUB_BASE_REF:-}" ]; then
  target=origin/$GITHUB_BASE_REF
else
  target=origin/dev
fi

root=$(git rev-parse --show-toplevel)
cd "$root"

if ! git rev-parse -q --verify "$target^{commit}" >/dev/null; then
  echo "迁移检查没法运行：找不到目标分支 $target。请先 git fetch，或把目标分支作为参数传进来。" >&2
  exit 2
fi
if ! base=$(git merge-base HEAD "$target"); then
  echo "迁移检查没法运行：当前分支和 $target 没有共同祖先（CI 里需要 fetch-depth: 0）。" >&2
  exit 2
fi

is_migration() {
  for p in $patterns; do
    case $1 in $p) return 0 ;; esac
  done
  return 1
}

annotate() { [ -n "${GITHUB_ACTIONS:-}" ] && echo "::error file=$1::$2"; return 0; }

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# Published migrations: "<blob> <path>" on the merge base, sorted by path.
git ls-tree -r "$base" | while IFS='	' read -r meta path; do
  is_migration "$path" && echo "${meta##* } $path"
done | sort -k2 > "$tmp/published"

# Migrations on this branch (working tree, including uncommitted and untracked files).
git ls-files -co --exclude-standard | sort -u | while IFS= read -r path; do
  [ -f "$path" ] && is_migration "$path" && echo "$(git hash-object -- "$path") $path"
done | sort -k2 > "$tmp/current"

modified=0
deleted=0
added=0
unchanged=0
: > "$tmp/added"
while read -r blob path; do
  now=$(awk -v p="$path" '$2 == p { print $1 }' "$tmp/current")
  if [ -z "$now" ]; then
    deleted=$((deleted + 1))
    echo "$path" >> "$tmp/deleted"
  elif [ "$now" != "$blob" ]; then
    modified=$((modified + 1))
    echo "$path" >> "$tmp/modified"
  else
    unchanged=$((unchanged + 1))
  fi
done < "$tmp/published"
while read -r _ path; do
  awk -v p="$path" '$2 == p { found = 1 } END { exit !found }' "$tmp/published" || {
    added=$((added + 1))
    echo "$path" >> "$tmp/added"
  }
done < "$tmp/current"

if [ "$modified" -eq 0 ] && [ "$deleted" -eq 0 ]; then
  echo "迁移检查通过：对比 $target，$unchanged 个已发布迁移内容未变，新增迁移 $added 个。"
  sed 's/^/  新增 /' "$tmp/added"
  exit 0
fi

echo "迁移检查失败：已发布迁移不能修改，请新增一个补偿迁移。"
echo "规则：已经存在于目标分支（$target）的迁移只能新增、不能修改——不改 SQL、不改文件名、不追加语句。"
echo "已经跑过这个迁移的库按版本号会直接跳过它，改动的内容在这些库上永远不会执行。"
echo
if [ -f "$tmp/modified" ]; then
  while IFS= read -r path; do
    echo "被修改：$path"
    annotate "$path" "已发布迁移不能修改，请新增一个补偿迁移。$path 已存在于 $target，内容被改动。"
    git --no-pager diff --no-color --stat "$base" -- "$path" | sed 's/^/    /'
  done < "$tmp/modified"
fi
if [ -f "$tmp/deleted" ]; then
  while IFS= read -r path; do
    echo "被删除或改名：$path"
    annotate "$path" "已发布迁移不能删除或改名，请恢复原文件，需要调整结构就新增一个补偿迁移。"
  done < "$tmp/deleted"
fi
echo
echo "怎么改：把上面的文件恢复成 $target 上的内容（git checkout $base -- <文件>），"
echo "再新建下一个版本的迁移文件写补充的 SQL，先判断表、字段、索引是否存在再创建。"
echo
summary="失败项共 $((modified + deleted)) 个，就是上面列出的文件"
[ "$modified" -gt 0 ] && summary="$summary（修改 $modified 个"
[ "$deleted" -gt 0 ] && { [ "$modified" -gt 0 ] && summary="$summary，删除或改名 $deleted 个" || summary="$summary（删除或改名 $deleted 个"; }
summary="$summary）；除此之外没有其他失败项"
if [ "$added" -gt 0 ]; then
  summary="$summary，新增的 $added 个迁移检查通过"
fi
echo "$summary。"
[ "$added" -gt 0 ] && sed 's/^/  新增（通过）/' "$tmp/added"
exit 1
