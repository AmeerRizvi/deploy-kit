#!/bin/sh
# Build, sign, notarize and publish: ./mac/release.sh 0.1.1
set -eu
exec python3 "$(dirname "$0")/release.py" "$@"
