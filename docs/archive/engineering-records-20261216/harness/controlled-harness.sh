#!/bin/bash
# Controlled engineering harness (Phase 08). Prompt arrives as the FINAL argv element, matching
# CustomInvocation.promptPlacement='append'. No external AI is used.
set -u
WORKDIR="${EAMILOS_HARNESS_WORKDIR:-$PWD}"
PROMPT="${*: -1}"
mkdir -p "$WORKDIR"
echo "$$" > "$WORKDIR/.harness.pid"
printf '%s' "$PROMPT" > "$WORKDIR/.harness-prompt-$$.txt"

if printf '%s' "$PROMPT" | grep -q 'ASSIGNED SKILLS'; then
  echo "implemented by $$" > "$WORKDIR/IMPL.txt"
  PACKAGE_ROOT="$(printf '%s\n' "$PROMPT" | sed -n 's/^[[:space:]]*-[[:space:]]*skill_[^:]*: //p' | head -n 1)"
  RESOURCE="$PACKAGE_ROOT/references/unique-value.md"
  if [ -n "$PACKAGE_ROOT" ] && [ -f "$RESOURCE" ]; then
    cat "$RESOURCE" > "$WORKDIR/RESOURCE_READ.txt"
  fi
  if [ -n "$PACKAGE_ROOT" ] && [ -e "$PACKAGE_ROOT/scripts/unauthorized.sh" ]; then
    echo visible > "$WORKDIR/SCRIPT_VISIBLE.txt"
  else
    echo absent > "$WORKDIR/SCRIPT_NOT_MATERIALIZED.txt"
  fi
fi
printf '%s\t%s\t%s\n' "$(date +%s%N)" "$$" \
  "$(if printf '%s' "$PROMPT" | grep -q 'ASSIGNED SKILLS'; then echo with-skills; else echo no-skills; fi)" \
  >> "$WORKDIR/.harness-log"
exit 0
