#!/bin/sh
# Tests scripts/issue-label.sh. Run: sh scripts/issue-label_test.sh
set -eu

SCRIPT=$(cd "$(dirname "$0")" && pwd)/issue-label.sh
ROOT=$(mktemp -d)
trap 'rm -rf "$ROOT"' EXIT
unset ISSUE_TITLE || true

fail() { echo "FAIL: $*" >&2; exit 1; }

assert_label() {
  title=$1
  expected=$2
  actual=$(sh "$SCRIPT" "$title")
  [ "$actual" = "$expected" ] || fail "arg '$title': expected '$expected', got '$actual'"

  actual_env=$(ISSUE_TITLE="$title" sh "$SCRIPT")
  [ "$actual_env" = "$expected" ] || fail "env '$title': expected '$expected', got '$actual_env'"

  actual_stdin=$(printf '%s\n' "$title" | sh "$SCRIPT")
  [ "$actual_stdin" = "$expected" ] || fail "stdin '$title': expected '$expected', got '$actual_stdin'"
}

# Prefix matches.
assert_label '[缺陷] 登录页面白屏' 'bug'
assert_label '[缺陷]' 'bug'
assert_label '[优化] 支持快捷键' 'enhancement'
assert_label '[优化]' 'enhancement'

# Non-matching titles produce empty output.
assert_label '' ''
assert_label '普通问题反馈' ''
assert_label '[其他] 标题' ''
assert_label '前缀 [缺陷] 不在开头' ''
assert_label ' [缺陷] 前面有空格' ''
assert_label '-n [缺陷]' ''
assert_label '-e' ''

# Titles with quotes, backticks, and $() must not execute anything.
assert_label '[缺陷] 含"双引号"和'\''单引号'\''' 'bug'
assert_label "[优化] 含反引号 \`touch $ROOT/pwn1\` 和 \$(touch $ROOT/pwn2)" 'enhancement'
assert_label "\$(touch $ROOT/pwn3)" ''
assert_label "\`touch $ROOT/pwn4\`" ''
assert_label "'; touch $ROOT/pwn5; echo '" ''
assert_label "\" && touch $ROOT/pwn6 #" ''

for f in pwn1 pwn2 pwn3 pwn4 pwn5 pwn6; do
  [ ! -e "$ROOT/$f" ] || fail "command injection executed: $f"
done

echo "ok: issue-label"
