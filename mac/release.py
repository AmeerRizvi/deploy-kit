"""Local macOS releases. Signing credentials stay in the login Keychain."""
import argparse
from contextlib import contextmanager
import datetime as dt
import hashlib
import html
import json
import os
from pathlib import Path
import plistlib
import re
import shlex
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
import uuid

MAC = Path(__file__).resolve().parent
TEAM = "G5C5MA4XSS"
IDENTITY = f"Developer ID Application: JOYBOY TECHNOLOGIES FZC LLC ({TEAM})"
LSREGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"


def dmg_name(version):
    """Downloads carry their version, so saved copies are easy to tell apart."""
    return f"Ops-{version}.dmg"


def unregister_app(path):
    # Gatekeeper can register temporary bundles. Keep them out of app search.
    subprocess.run([LSREGISTER, "-u", str(path)], stdout=subprocess.DEVNULL,
                   stderr=subprocess.DEVNULL, check=False)


@contextmanager
def release_workspace():
    with tempfile.TemporaryDirectory(prefix="ops-release-", suffix=".noindex") as temp:
        work = Path(temp)
        try:
            yield work
        finally:
            unregister_app(work / "image/Ops.app")


def run(*args, cwd=MAC, capture=False, **kwargs):
    result = subprocess.run([str(a) for a in args], cwd=cwd, check=True,
                            stdout=subprocess.PIPE if capture else None,
                            **kwargs)
    return result.stdout.decode().strip() if capture else None


def digest(path):
    with open(path, "rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def signature(path, app=False):
    run("codesign", "--verify", "--strict", "--verbose=2", path,
        *(["--deep"] if app else []))
    info = subprocess.run(["codesign", "-dvv", str(path)], check=True,
                          capture_output=True, text=True).stderr
    if f"TeamIdentifier={TEAM}\n" not in info or f"Authority={IDENTITY}\n" not in info:
        raise ValueError(f"{path} is not signed with the JOYBOY Developer ID")
    run("xcrun", "stapler", "validate", path)
    if app:
        run("spctl", "--assess", "--type", "execute", "--verbose=2", path)
    else:
        run("spctl", "--assess", "--type", "open", "--context",
            "context:primary-signature", "--verbose=2", path)


def notarize(path, profile):
    print(f"Submitting {path.name} to Apple; waiting for acceptance…", flush=True)
    result = json.loads(run("xcrun", "notarytool", "submit", path,
                           "--keychain-profile", profile, "--wait", "--timeout", "30m",
                           "--output-format", "json", capture=True))
    if result.get("status") != "Accepted":
        raise ValueError(f"Apple did not accept the release: {result}")
    if path.suffix != ".zip":
        run("xcrun", "stapler", "staple", path)


def build(version, number, work, profile):
    identity = os.environ.get("OPS_SIGN_IDENTITY", IDENTITY)
    identities = run("security", "find-identity", "-v", "-p", "codesigning", capture=True)
    if identity not in identities:
        raise ValueError("JOYBOY signing identity unavailable in Keychain")
    run("swift", "test", "--build-system", "native")
    run("swift", "build", "--build-system", "native", "-c", "release")
    binary = Path(run("swift", "build", "--build-system", "native", "-c", "release",
                      "--show-bin-path", capture=True))
    stage = work / "image"
    app = stage / "Ops.app"
    (app / "Contents/MacOS").mkdir(parents=True)
    resources = app / "Contents/Resources"
    resources.mkdir()
    shutil.copy2(binary / "Ops", app / "Contents/MacOS/Ops")
    shutil.copy2(MAC / "Packaging/AppIcon.icns", resources)
    for bundle in binary.glob("*.bundle"):
        shutil.copytree(bundle, resources / bundle.name)
    info = plistlib.loads((MAC / "Packaging/Info.plist").read_bytes())
    info["CFBundleShortVersionString"] = version
    info["CFBundleVersion"] = str(number)
    (app / "Contents/Info.plist").write_bytes(plistlib.dumps(info))
    run("codesign", "--force", "--options", "runtime", "--timestamp", "--sign", identity, app)
    archive = work / "Ops.zip"
    run("ditto", "-c", "-k", "--keepParent", app, archive)
    notarize(archive, profile)
    # A ZIP cannot hold a stapled ticket; staple the app before packaging the DMG.
    run("xcrun", "stapler", "staple", app)
    signature(app, app=True)
    (stage / "Applications").symlink_to("/Applications")
    dmg = work / dmg_name(version)
    run("hdiutil", "create", "-volname", "Ops", "-srcfolder", stage,
        "-format", "UDZO", dmg)
    run("codesign", "--timestamp", "--sign", identity, dmg)
    notarize(dmg, profile)
    return dmg


def inspect(dmg, version, work):
    signature(dmg)
    run("hdiutil", "verify", dmg)
    mount = work / "mounted"
    mount.mkdir()
    run("hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, dmg)
    try:
        app = mount / "Ops.app"
        signature(app, app=True)
        info = plistlib.loads((app / "Contents/Info.plist").read_bytes())
        if info["CFBundleShortVersionString"] != version:
            raise ValueError("Requested version does not match the signed app")
        if info["CFBundleIdentifier"] != "work.joyboy.ops":
            raise ValueError("Unexpected app bundle identifier")
        architectures = run("lipo", "-archs", app / "Contents/MacOS/Ops", capture=True).split()
        return info, architectures
    finally:
        unregister_app(mount / "Ops.app")
        run("hdiutil", "detach", mount)


def release_page(meta):
    version = html.escape(meta["version"])
    base = f"/downloads/mac/{version}"
    dmg = html.escape(dmg_name(meta["version"]))
    notes = html.escape(meta["notes"])
    platform = "Apple Silicon" if meta["architectures"] == ["arm64"] else ", ".join(meta["architectures"])
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ops for Mac</title><style>
:root{{color-scheme:light dark;font-family:system-ui,-apple-system,sans-serif}}body{{margin:0;background:light-dark(#fafafa,#0a0a0a);color:light-dark(#171717,#fafafa)}}
main{{max-width:520px;margin:10vh auto;padding:32px}}h1{{font-size:32px;letter-spacing:-.03em;margin-bottom:8px}}p{{line-height:1.6}}
.muted{{color:light-dark(#666,#aaa)}}.button{{display:inline-block;background:light-dark(#171717,#fafafa);color:light-dark(#fff,#171717);padding:12px 18px;border-radius:8px;text-decoration:none;font-weight:600;margin:12px 0}}
a{{color:inherit}}pre{{white-space:pre-wrap;font:inherit;line-height:1.6}}code{{font-size:12px;overflow-wrap:anywhere}}hr{{border:0;border-top:1px solid light-dark(#ddd,#333);margin:28px 0}}
</style></head><body><main><a href="/">← Ops portal</a><h1>Ops for Mac</h1>
<p class="muted">Version {version} · {meta['sizeBytes'] / 1_000_000:.1f} MB<br>{html.escape(platform)} · macOS {html.escape(meta['minimumOS'])} or later</p>
<a class="button" href="{base}/{dmg}">Download Ops {version} for Mac</a>
<p>Open the DMG and drag Ops into Applications.</p>
<p class="muted">Signed by JOYBOY TECHNOLOGIES FZC LLC and notarized by Apple.</p>
<hr><h2>Release notes</h2><pre>{notes}</pre>
<p><a href="{base}/SHA256SUMS">SHA-256 checksum</a></p><code>{meta['sha256']}</code>
</main></body></html>"""


# The lock serializes publishes. Only a verified, complete directory can become current.
PUBLISH = r'''
set -eu
root=$1; version=$2; expected=$3; nonce=$4; dmg=$5
mkdir -p "$root/releases"
if ! mkdir "$root/.publish-lock"; then echo 'Another release is publishing; retry later.' >&2; exit 1; fi
stage="$root/.incoming-$nonce"
cleanup() { rm -rf "$stage"; rm -f "$root/.current-$nonce" "$root/.previous-$nonce"; rmdir "$root/.publish-lock"; }
trap cleanup EXIT
mkdir "$stage"
tar -xzf - -C "$stage"
cd "$stage"
sha256sum -c SHA256SUMS
test "$(sha256sum "$dmg" | cut -d ' ' -f 1)" = "$expected"
chmod 755 "$root" "$root/releases" "$stage"
chmod 644 "$stage"/*
destination="$root/releases/$version"
if [ -e "$destination" ]; then
    test "$(sha256sum "$destination/$dmg" | cut -d ' ' -f 1)" = "$expected" || {
        echo 'This version already exists with different contents. Choose a new version.' >&2; exit 1;
    }
else
    mv "$stage" "$destination"
fi
cd "$root"
if [ -L current ]; then
    old=$(readlink current)
    if [ "$old" != "releases/$version" ]; then
        ln -s "$old" ".previous-$nonce"
        mv -Tf ".previous-$nonce" previous
    fi
fi
ln -s "releases/$version" ".current-$nonce"
mv -Tf ".current-$nonce" current
echo "Published Ops $version"
'''


def publish(folder, meta, host, root, public_url, work):
    if not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_.@-]*", host):
        raise ValueError("Use an SSH alias or user@hostname for OPS_RELEASE_HOST")
    if not re.fullmatch(r"/[A-Za-z0-9_/-]+", root) or ".." in root or root == "/":
        raise ValueError("OPS_RELEASE_DIR must be an absolute directory without spaces or '..'")
    ssh = ["ssh", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=15", host]
    # Send the script as a quoted command; stdin carries only the release archive.
    name = dmg_name(meta["version"])
    command = shlex.join(["sh", "-c", PUBLISH, "ops-publish", root, meta["version"], meta["sha256"], uuid.uuid4().hex, name])
    archive = work / "release.tgz"
    with tarfile.open(archive, "w:gz") as tar:
        for file in (name, "SHA256SUMS", "release.json", "index.html"):
            tar.add(folder / file, arcname=file)
    with archive.open("rb") as source:
        run(*ssh, command, stdin=source)
    url = f"{public_url}/downloads/mac/{meta['version']}/{name}"
    print("Checking the published download over HTTPS…", flush=True)
    with urllib.request.urlopen(url, timeout=120) as response:
        if hashlib.file_digest(response, "sha256").hexdigest() != meta["sha256"]:
            raise ValueError("Published download checksum does not match")
    with urllib.request.urlopen(f"{public_url}/download/mac.json", timeout=30) as response:
        if json.load(response)["sha256"] != meta["sha256"]:
            raise ValueError("Latest release metadata does not match")
    # The latest link redirects to the versioned file name.
    latest = urllib.request.urlopen(urllib.request.Request(f"{public_url}/download/mac", method="HEAD"), timeout=30)
    if not latest.url.endswith(f"/{name}"):
        raise ValueError(f"/download/mac ends at {latest.url}, not {name}; check the Caddy configuration")
    print(f"Published and verified: {public_url}/download/mac\nRelease details: {public_url}/download")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("version", help="Release version, for example 0.1.1")
    parser.add_argument("--build-number", type=int, help="Defaults to a UTC timestamp")
    parser.add_argument("--notes", type=Path, help="UTF-8 release notes file")
    parser.add_argument("--publish-existing", type=Path, help="Publish an already signed and notarized DMG; verifies its version and signatures")
    parser.add_argument("--no-publish", action="store_true", help="Build and verify locally without uploading")
    args = parser.parse_args()
    if not re.fullmatch(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)", args.version):
        parser.error("version must be three numbers, for example 0.1.1")
    if args.build_number is not None and args.build_number < 1:
        parser.error("build-number must be positive")
    if sys.platform != "darwin":
        parser.error("Run this command on the signing Mac")
    public_url = os.environ.get("OPS_PUBLIC_URL", "https://ops.joyboy.work").rstrip("/")
    if not public_url.startswith("https://"):
        parser.error("OPS_PUBLIC_URL must use HTTPS")
    notes = args.notes.resolve().read_text() if args.notes else "Improvements and fixes."
    number = args.build_number or dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d%H%M%S")
    profile = os.environ.get("OPS_NOTARY_PROFILE", "ops-notary")
    dist = MAC / "dist"
    dist.mkdir(exist_ok=True)
    lock = dist / ".release-lock"
    try:
        lock.mkdir()
    except FileExistsError:
        raise ValueError(f"Another local release is running. If it stopped unexpectedly, remove {lock}")
    try:
        with release_workspace() as work:
            dmg = args.publish_existing.resolve() if args.publish_existing else build(args.version, number, work, profile)
            info, architectures = inspect(dmg, args.version, work)
            sha = digest(dmg)
            folder = dist / "releases" / args.version
            local = folder / dmg_name(args.version)
            if local.exists() and digest(local) != sha:
                raise ValueError("A different local release already uses this version; choose a new version")
            folder.mkdir(parents=True, exist_ok=True)
            if dmg != local:
                shutil.copy2(dmg, local)
            meta = {"version": args.version, "build": info["CFBundleVersion"],
                    "sizeBytes": dmg.stat().st_size, "sha256": sha, "architectures": architectures,
                    "minimumOS": info["LSMinimumSystemVersion"], "notes": notes,
                    "publishedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
                    "download": f"/downloads/mac/{args.version}/{local.name}"}
            (folder / "release.json").write_text(json.dumps(meta, indent=2) + "\n")
            (folder / "SHA256SUMS").write_text(f"{sha}  {local.name}\n")
            (folder / "index.html").write_text(release_page(meta))
            print(f"Verified release: {local}", flush=True)
            if not args.no_publish:
                publish(folder, meta, os.environ.get("OPS_RELEASE_HOST", "ops"),
                        os.environ.get("OPS_RELEASE_DIR", "/opt/ops-downloads"), public_url, work)
    finally:
        lock.rmdir()


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, subprocess.CalledProcessError) as error:
        print(f"Release stopped: {error}", file=sys.stderr)
        sys.exit(1)
