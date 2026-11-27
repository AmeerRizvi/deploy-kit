#!/usr/bin/env bash
# Release ids are validated to [A-Za-z0-9_.-], so ls-by-mtime is safe here.
# shellcheck disable=SC2012
# Runs ON THE SERVER, piped over ssh by the static workflow.
#
#   bash -s -- activate <site-dir> <release-id> <archive> [keep]
#   bash -s -- rollback <site-dir>
#
# Layout: <site-dir>/releases/<id>/ and <site-dir>/current -> releases/<id>
# Point your web server (Caddy root) at <site-dir>/current.
set -Eeuo pipefail

mode=$1 site=$2
releases="$site/releases"

switch_to() {
  ln -sfn "$1" "$site/current.next"
  mv -Tf "$site/current.next" "$site/current"
  printf '%s\t%s\t%s\n' "$(date -u +%FT%TZ)" "$mode" "$(basename "$1")" >> "$site/releases.log"
}

case "$mode" in
  activate)
    id=$3 archive=$4 keep=${5:-5}
    [[ "$id" =~ ^[A-Za-z0-9_.-]+$ ]] || { echo "bad release id" >&2; exit 1; }
    install -d -m 755 "$releases/$id"
    tar -xzf "$archive" -C "$releases/$id"
    rm -f "$archive"
    test -f "$releases/$id/index.html" || { echo "release has no index.html" >&2; rm -rf "${releases:?}/$id"; exit 1; }
    switch_to "$releases/$id"
    # Keep the newest $keep releases (the live one is always among them).
    ls -1dt "$releases"/*/ | tail -n +"$((keep + 1))" | xargs -r rm -rf
    echo "Live: $id"
    ;;
  rollback)
    live=$(readlink -f "$site/current")
    prev=$(ls -1dt "$releases"/*/ | sed 's:/$::' | grep -vxF "$live" | head -n 1 || true)
    [[ -n "$prev" ]] || { echo "no older release to roll back to" >&2; exit 1; }
    switch_to "$prev"
    # Age the bad release so a second rollback walks further back instead of
    # bouncing, and so the next deploy prunes it first.
    touch -d '1970-01-01' "$live"
    echo "Rolled back to $(basename "$prev")"
    ;;
  *) echo "mode must be activate or rollback" >&2; exit 1 ;;
esac
