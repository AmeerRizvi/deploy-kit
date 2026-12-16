# Ops for Mac releases

Run on the signing Mac, from the repository root:

```sh
./mac/release.sh 0.1.1 --notes mac/releases/0.1.1.md
```

Or just `./mac/release.sh 0.1.1` to use the default release notes. Each version must
be new. The command runs Swift tests, builds a release, stamps the version and a
UTC build number, signs with JOYBOY's Developer ID, notarizes with Apple, staples
the tickets, and verifies both the app and DMG with Gatekeeper. Then it uploads
over SSH, checks the server checksum, and atomically switches the current release.
A failed build, signing, notarization or upload leaves the current download alone.

Requirements: Xcode command-line tools, Python 3.11+, the JOYBOY Developer ID
Application identity with private key in the login Keychain, the `ops-notary`
notarytool Keychain profile, and the trusted `ssh ops` connection. No Apple login
is needed per release. Keep a secure backup of the signing identity in Keychain.

DMGs are named `Ops-<version>.dmg`. Files are kept under `mac/dist/releases/<version>/` locally and
`/opt/ops-downloads/releases/<version>/` on the server. Signing keys and passwords
are never included in the release upload. Do not commit DMGs to Git.

Development app bundles live in `mac/dist/build.noindex/`; release staging uses
temporary `.noindex` folders and unregisters temporary app bundles when finished.
This keeps build copies out of macOS app search. Install the DMG's app into
`/Applications` and eject the DMG after installing.

Options:

```sh
# Build, sign and notarize locally without publishing.
./mac/release.sh 0.1.1 --no-publish

# Publish an existing signed, stapled DMG without rebuilding it.
# The embedded app version, JOYBOY identity and notarization are verified first.
./mac/release.sh 0.2.0 --publish-existing mac/dist/releases/0.2.0/Ops-0.2.0.dmg --notes mac/releases/0.2.0.md
```

Override `OPS_SIGN_IDENTITY`, `OPS_NOTARY_PROFILE`, `OPS_RELEASE_HOST`,
`OPS_RELEASE_DIR` or `OPS_PUBLIC_URL` via environment variables when needed.
`--build-number` overrides the timestamp build number. The checked-in
`Packaging/Info.plist` is not modified by releases. This build targets the
architecture of the Mac running the command (currently Apple Silicon).

The portal's Caddy configuration is in `panel/Caddyfile`. Install it as
`/etc/caddy/deploy-panel.caddy`, validate the full `/etc/caddy/Caddyfile`, then
reload Caddy. The release command does not redeploy the panel or change Caddy.
Downloads work independently of the panel container:

- `/download/mac`: latest DMG, public, no login required. It redirects to
  `/download/mac/Ops-<version>.dmg`, so the saved file is named with its version.
- `/download`: current version, release notes and installation instructions.
- `/download/mac.json`: current version, platform, checksum and file size.
- `/downloads/mac/<version>/Ops-<version>.dmg`: a retained, version-specific release.
  Releases before 0.2.0 are named `Ops.dmg`.
- `/downloads/mac/<version>/SHA256SUMS`: its checksum.

To roll back, atomically point `current` at a retained version (replace `0.1.0`):

```sh
ssh ops 'set -eu; cd /opt/ops-downloads; mkdir .publish-lock; trap "rmdir .publish-lock" EXIT; ls releases/0.1.0/*.dmg; ln -s releases/0.1.0 .rollback; mv -Tf .rollback current'
```

The server's `previous` symlink records the prior release. Old versions are never
deleted automatically. If a release process is forcibly killed, inspect and
remove its stale `.publish-lock` before retrying.
