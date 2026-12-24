#!/usr/bin/env bash
# Moves the server to a commit from main, and goes back if the new version isn't healthy.
# Usage: deploy/update.sh FULL_COMMIT_ID
set -euo pipefail

start() { docker compose up -d --build --wait --remove-orphans; }

main() { # a function, so bash reads all of it before git replaces this file
  cd "$(dirname "$0")/.."
  local commit="${1:-}" before
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "Usage: deploy/update.sh FULL_COMMIT_ID" >&2; exit 2; }
  git fetch --quiet origin main
  git merge-base --is-ancestor "$commit" origin/main || { echo "That commit isn't on main" >&2; exit 2; }
  before="$(git rev-parse HEAD)"

  bash deploy/backup.sh --local # the new version may change the tables
  git checkout --quiet --detach "$commit"
  if start; then
    echo "Now running $commit"
    return
  fi
  echo "The new version isn't healthy. Going back to $before" >&2
  docker compose logs --tail 30 poller api >&2
  git checkout --quiet --detach "$before"
  start
  exit 1
}

main "$@"
