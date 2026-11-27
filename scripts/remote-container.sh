#!/usr/bin/env bash
# Runs ON THE SERVER, piped over ssh by the container workflow.
#
#   bash -s -- <app-dir> <image> <service> <health-timeout> <migrate-command|-> <git-sha>
#
# Expects in <app-dir>:
#   compose.yml.next uploaded by this run; uses image: ${IMAGE} and env_file app.env
#   app.env.next     uploaded by this run from the deploy panel (mode 600)
# Maintains in <app-dir>:
#   compose.yml, app.env   live files (previous copies kept as *.prev for rollback)
#   .current-image   image that is live now (rollback target)
#   releases.log     one line per deploy attempt
#
# Exit codes: 0 deployed, 1 failed and rolled back (or nothing to roll back to), 2 rollback also failed.
set -Eeuo pipefail

app_dir=$1 image=$2 service=$3 health_timeout=$4 migrate=$5 git_sha=$6

cd "$app_dir"
test -f compose.yml.next || { echo "missing $app_dir/compose.yml.next" >&2; exit 1; }
test -s app.env.next  || { echo "missing $app_dir/app.env.next (env from the panel)" >&2; exit 1; }
docker image inspect "$image" >/dev/null || { echo "image $image is not on this server" >&2; exit 1; }

log() { printf '%s\t%s\t%s\t%s\n' "$(date -u +%FT%TZ)" "$git_sha" "$image" "$1" >> releases.log; }
compose() { docker compose -f compose.yml "$@"; }

previous_image=$(cat .current-image 2>/dev/null || true)
echo "previous image: ${previous_image:-none}"

# Swap in the new compose file and env, keeping the old ones for rollback.
swap_in() {
  [[ -f compose.yml ]] && cp -p compose.yml compose.yml.prev
  [[ -f app.env ]] && cp -p app.env app.env.prev
  install -m 644 compose.yml.next compose.yml
  install -m 600 app.env.next app.env
  rm -f compose.yml.next app.env.next
}
restore_files() {
  [[ -f compose.yml.prev ]] && install -m 644 compose.yml.prev compose.yml
  [[ -f app.env.prev ]] && install -m 600 app.env.prev app.env
  return 0
}
swap_in

# Containers started by hand with `docker run` under a name compose wants. They block
# `compose up`, so the first deploy parks them (stop + rename) and restores them on failure.
parked=()
park_legacy() {
  local name label
  for name in $(IMAGE=$image compose config 2>/dev/null | awk '$1 == "container_name:" {print $2}'); do
    docker inspect "$name" >/dev/null 2>&1 || continue
    label=$(docker inspect -f '{{index .Config.Labels "com.docker.compose.project"}}' "$name")
    [[ -z "$label" ]] || continue
    echo "Taking over hand-started container $name"
    docker stop "$name" >/dev/null
    docker rename "$name" "$name-legacy"
    parked+=("$name")
  done
}
restore_legacy() {
  local name
  echo "Restoring the hand-started container(s): ${parked[*]}" >&2
  IMAGE=$image compose down --remove-orphans </dev/null || true
  for name in "${parked[@]}"; do
    if ! { docker rename "$name-legacy" "$name" && docker start "$name" >/dev/null; }; then log legacy-restore-failed; exit 2; fi
  done
  log restored-legacy
  exit 1
}

restore_previous() {
  ((${#parked[@]})) && restore_legacy
  if [[ -z "$previous_image" || "$previous_image" == "$image" ]]; then
    echo "No different previous image to roll back to; leaving the failed release for inspection." >&2
    log failed-no-rollback
    exit 1
  fi
  echo "Rolling back to $previous_image" >&2
  restore_files
  if IMAGE=$previous_image compose up -d --remove-orphans --pull never --wait --wait-timeout "$health_timeout" </dev/null; then
    echo "Rollback healthy on $previous_image" >&2
    log rolled-back
    exit 1
  fi
  echo "ROLLBACK FAILED: $service is down." >&2
  log rollback-failed
  exit 2
}

if [[ "$migrate" != "-" ]]; then
  echo "::group::Migrate"
  # Runs before new code serves traffic. Migrations must stay compatible with the
  # previous image, because a rollback restores the image, not the schema.
  if ! IMAGE=$image compose run --rm --no-deps -T "$service" sh -c "$migrate" </dev/null; then
    echo "::endgroup::"
    echo "Migration failed; the running release was not touched." >&2
    restore_files
    log migrate-failed
    exit 1
  fi
  echo "::endgroup::"
fi

echo "::group::Roll out"
park_legacy
# --wait blocks until every service is running and, where the image or compose
# file declares a HEALTHCHECK, healthy.
if ! IMAGE=$image compose up -d --remove-orphans --pull never --wait --wait-timeout "$health_timeout" </dev/null; then
  echo "::endgroup::"
  echo "::group::Logs from the failed release"
  IMAGE=$image compose logs --tail 120 </dev/null || true
  echo "::endgroup::"
  restore_previous
fi
echo "::endgroup::"

for name in ${parked[@]+"${parked[@]}"}; do docker rm "$name-legacy" >/dev/null || true; done
printf '%s\n' "$image" > .current-image
log deployed
echo "Deployed $image"

# Image retention is managed separately. This can be a shared production host;
# a deploy must preserve rollback images and other applications' cached images.
