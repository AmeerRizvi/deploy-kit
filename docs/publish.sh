#!/usr/bin/env bash
# Builds the public docs and publishes them to the Ops host, where Caddy serves
# /docs (HTML), /docs/docs.js and /docs.md (Markdown for agents) straight from disk,
# independent of the panel container.
#
#   ./docs/publish.sh            # needs the `ops` SSH alias (see INFRA.md)
#
# Layout on the host: /opt/ops-docs/releases/<id>/ and /opt/ops-docs/current -> releases/<id>.
# Roll back: ssh ops 'ln -sfn /opt/ops-docs/releases/<older-id> /opt/ops-docs/current.next && mv -Tf /opt/ops-docs/current.next /opt/ops-docs/current'
set -Eeuo pipefail
cd "$(dirname "$0")/.."
host=${OPS_DOCS_HOST:-ops}

bun docs/build.ts
id="$(date -u +%Y%m%dT%H%M%SZ)-$(git rev-parse --short HEAD)"
[[ -z "$(git status --porcelain -- docs)" ]] || id="$id-dirty"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
archive=$tmp/site.tgz
COPYFILE_DISABLE=1 tar --no-xattrs -C docs/dist -czf "$archive" .
scp -q "$archive" "$host:/tmp/ops-docs-$id.tgz"
ssh "$host" bash -s -- "$id" <<'REMOTE'
set -Eeuo pipefail
id=$1 root=/opt/ops-docs archive=/tmp/ops-docs-$1.tgz
install -d -m 755 "$root/releases/$id"
tar -xzf "$archive" -C "$root/releases/$id" --no-same-owner
rm -f "$archive"
test -s "$root/releases/$id/index.html" -a -s "$root/releases/$id/ops.md"
# Caddy runs as its own user: everything must be world-readable.
chmod -R u=rwX,go=rX "$root/releases/$id"
ln -sfn "$root/releases/$id" "$root/current.next"
mv -Tf "$root/current.next" "$root/current"
ls -1dt "$root/releases"/*/ | tail -n +6 | xargs -r rm -rf
echo "Live docs: $id"
REMOTE
