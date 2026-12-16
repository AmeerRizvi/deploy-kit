#!/bin/zsh
# Builds "Ops.app" into a folder excluded from Spotlight and opens it.
#   ./run.sh             debug build, then open
#   ./run.sh --release   optimised build
#   ./run.sh --no-open   build only
set -euo pipefail
cd "${0:A:h}"

config=debug; launch=true
for arg in "$@"; do
  case "$arg" in
    --release) config=release ;;
    --no-open) launch=false ;;
    *) print -u2 "Unknown option: $arg"; exit 2 ;;
  esac
done

# The native build system doesn't need Xcode's separate Metal toolchain for SwiftTerm.
swift build --build-system native -c $config
bin=$(swift build --build-system native -c $config --show-bin-path)

app="dist/build.noindex/Ops.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources"
cp "$bin/Ops" "$app/Contents/MacOS/"
cp Packaging/Info.plist "$app/Contents/"
cp Packaging/AppIcon.icns "$app/Contents/Resources/"
for bundle in "$bin"/*.bundle(N); do cp -R "$bundle" "$app/Contents/Resources/"; done

# A stable identity, so the Keychain recognises the app after a rebuild.
identity=${SIGN_IDENTITY:-$(security find-identity -v -p codesigning | sed -nE 's/.*"(Apple Development: [^"]+)".*/\1/p' | head -1)}
[[ -n "$identity" ]] || print -u2 "No signing certificate found; the Keychain will ask again after each rebuild."
codesign --force --options runtime --timestamp=none --sign "${identity:--}" "$app"
print "Built $PWD/$app"
[[ $launch == false ]] || open "$app"
