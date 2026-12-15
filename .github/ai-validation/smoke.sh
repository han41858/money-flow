#!/usr/bin/env bash
set -euo pipefail

image="$1"
candidate="$(mktemp -d)"
trap 'rm -rf -- "$candidate"' EXIT
git archive HEAD | tar -x -C "$candidate"
isolation=(
  --rm --network none --read-only --cap-drop ALL
  --security-opt no-new-privileges --pids-limit 384 --cpus 2 --memory 3g
  --user "$(id -u):$(id -g)" --tmpfs /tmp:rw,nosuid,nodev,size=1g
  --env HOME=/tmp --workdir /candidate --entrypoint /bin/sh
)

run_check() {
  local stage="$1" log reported
  shift
  log="$(mktemp)"
  if "$@" 2>&1 | tee "$log"; then
    return
  fi
  reported="$(tail -n 24 "$log")"
  reported="${reported//\%/%25}"
  reported="${reported//$'\r'/%0D}"
  reported="${reported//$'\n'/%0A}"
  printf '::error::%s 단계 실패%%0A%s\n' "$stage" "$reported"
  return 1
}

run_check format docker run "${isolation[@]}" \
  --mount "type=bind,source=$candidate,target=/candidate" \
  "$image" -ec 'money-flow-check format README.md'
cmp README.md "$candidate/README.md"

for stage in static firestore browser; do
  run_check "$stage" docker run "${isolation[@]}" \
    --mount "type=bind,source=$candidate,target=/candidate,readonly" \
    "$image" -ec \
    'cp -R . /tmp/project; cd /tmp/project; money-flow-check "$1"' \
    ai-validation "$stage"
done
