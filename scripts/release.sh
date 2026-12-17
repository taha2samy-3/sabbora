#!/usr/bin/env bash
# Push the current branch, wait for CI on that exact commit, then tag a release.
# The tag push starts .github/workflows/release.yml (images, Helm chart, GitHub release).
#
#   scripts/release.sh            # next patch version (v0.1.0 -> v0.1.1)
#   scripts/release.sh v0.2.0     # explicit version
set -euo pipefail

# Wait for a workflow run to finish; brief API/network errors are retried, not taken as failure.
wait_run() {
  local id=$1 state
  while :; do
    state=$(gh run view "$id" --json status,conclusion -q '.status+" "+.conclusion' 2>/dev/null || true)
    case $state in
      "completed success") return 0 ;;
      completed*) echo "run $id: ${state#completed }" >&2; return 1 ;;
      "") echo "  (GitHub unreachable, retrying)" ;;
      *) echo "  $state" ;;
    esac
    sleep 30
  done
}

branch=$(git branch --show-current)
sha=$(git rev-parse HEAD)

if [[ -n $(git status --porcelain) ]]; then
  echo "uncommitted changes: commit them first" >&2
  exit 1
fi

last=$(git tag --list 'v*.*.*' --sort=-v:refname | head -1)
if [[ $# -ge 1 ]]; then
  version=$1
elif [[ -n $last ]]; then
  IFS=. read -r major minor patch <<<"${last#v}"
  version="v$major.$minor.$((patch + 1))"
else
  version=v0.1.0
fi
[[ $version =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "version must look like v1.2.3" >&2; exit 1; }
if git rev-parse -q --verify "refs/tags/$version" >/dev/null; then
  echo "$version already exists" >&2
  exit 1
fi
[[ $branch == main ]] || echo "note: releasing from '$branch', not main"

echo "==> push $branch ($sha)"
git push -u origin "$branch"

echo "==> waiting for CI on ${sha:0:7}"
run=""
for _ in $(seq 60); do
  run=$(gh run list --workflow ci.yml --commit "$sha" --json databaseId -q '.[0].databaseId' 2>/dev/null || true)
  [[ -n $run ]] && break
  sleep 10
done
[[ -n $run ]] || { echo "no CI run started for this commit" >&2; exit 1; }

if ! wait_run "$run"; then
  echo "CI failed: no release. Details: gh run view $run --log-failed" >&2
  exit 1
fi

echo "==> CI green: tagging $version"
git tag -a "$version" -m "Sabbora $version"
git push origin "$version"

echo "==> waiting for the release workflow"
rel=""
for _ in $(seq 30); do
  rel=$(gh run list --workflow release.yml --branch "$version" --json databaseId -q '.[0].databaseId' 2>/dev/null || true)
  [[ -n $rel ]] && break
  sleep 10
done
if [[ -n $rel ]]; then
  wait_run "$rel"
  gh release view "$version" --web 2>/dev/null || gh release view "$version"
else
  echo "tag pushed; follow it with: gh run list --workflow release.yml"
fi
