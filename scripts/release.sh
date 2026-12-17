#!/usr/bin/env bash
# Push the current branch, wait for CI on that exact commit, then tag a release.
# The tag push starts .github/workflows/release.yml (images, Helm chart, release bundle);
# then this script creates the GitHub release with your gh account, under your name.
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

# Run a command again on failure (GitHub API timeouts), up to 5 tries.
retry() {
  local n
  for n in 1 2 3 4 5; do
    "$@" && return 0
    echo "  (try $n failed, retrying)" >&2
    sleep 15
  done
  return 1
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
[[ -n $rel ]] || { echo "the release workflow did not start: gh run list --workflow release.yml" >&2; exit 1; }
if ! wait_run "$rel"; then
  echo "release workflow failed: gh run view $rel --log-failed" >&2
  exit 1
fi

# The release is created here, with your gh account, so it is published under your name.
echo "==> creating the GitHub release $version as $(gh api user -q .login)"
bundle=$(mktemp -d)
trap 'rm -rf "$bundle"' EXIT
download() { rm -rf "${bundle:?}"/*; gh run download "$rel" -n release-bundle -D "$bundle"; }
retry download
(cd "$bundle" && sha256sum -c checksums.txt)
flags=(--verify-tag --title "$version" --notes-file "$bundle/release-notes.md" --generate-notes)
[[ $(cat "$bundle/prerelease") == true ]] && flags+=(--prerelease) || flags+=(--latest)
gh release create "$version" "${flags[@]}" \
  "$bundle"/sabbora-*.tgz "$bundle/mcp-config.example.json" "$bundle/checksums.txt"
gh release view "$version" --json url,author -q '.url+" (by "+.author.login+")"'
