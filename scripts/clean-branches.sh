#!/usr/bin/env bash
# Deletes finished task branches (claude/*) from origin.
# A branch goes only when all of its work is in dev and it has been quiet for a day.
# Usage: scripts/clean-branches.sh [--dry-run]   (needs full history of every branch)
set -euo pipefail

dry_run=${1:-}
quiet_seconds=$((24 * 60 * 60))
now=$(date +%s)

in_dev() {
  git merge-base --is-ancestor "$1" origin/dev && return 0
  # Rebased or cherry-picked work has other hashes, so compare the patches.
  # Patches say nothing about merge commits: a branch with one of its own stays.
  [ -z "$(git rev-list --merges "origin/dev..$1")" ] || return 1
  local missing
  missing=$(git cherry origin/dev "$1") || return 1
  ! grep -q '^+' <<<"$missing"
}

git for-each-ref --format='%(refname:lstrip=3) %(objectname) %(committerdate:unix)' refs/remotes/origin/claude |
  while read -r branch commit date; do
    if ! in_dev "$commit"; then
      echo "keep    $branch (has work that is not in dev)"
    elif ((now - date < quiet_seconds)); then
      echo "keep    $branch (changed in the last day)"
    elif [ "$dry_run" = --dry-run ]; then
      echo "would delete $branch $commit"
    else
      echo "delete  $branch (restore: git push origin $commit:refs/heads/$branch)"
      # The lease refuses the deletion if someone pushed after the fetch.
      git push --quiet "--force-with-lease=refs/heads/$branch:$commit" origin ":refs/heads/$branch" </dev/null ||
        echo "::warning::could not delete $branch"
    fi
  done
