#!/bin/sh
# Outputs the GitHub issue label for a given issue title prefix, or nothing.
set -eu

if [ "$#" -gt 0 ]; then
  title=$1
elif [ "${ISSUE_TITLE+set}" = "set" ]; then
  title=$ISSUE_TITLE
else
  IFS= read -r title || true
fi

case "$title" in
  '[缺陷]'*)
    printf 'bug\n'
    ;;
  '[优化]'*)
    printf 'enhancement\n'
    ;;
esac
