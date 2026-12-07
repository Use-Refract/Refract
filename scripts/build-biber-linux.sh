#!/bin/sh
# Builds the Linux biber tree (scripts/build-biber.sh) inside the pinned glibc 2.28 image of
# packaging/tools.lock, so it runs on Debian 10+, Ubuntu 20.04+, RHEL 8+ and newer.
# Usage: scripts/build-biber-linux.sh <amd64|arm64> <output-dir>
# Needs Docker. The image's architecture is the target's: on an arm64 machine amd64 would run
# under emulation (slow), so CI builds each architecture on its own runner.
set -eu
# shellcheck source-path=SCRIPTDIR source=tools-common.sh
. "$(dirname "$0")/tools-common.sh"
[ $# -eq 2 ] || die "usage: build-biber-linux.sh <amd64|arm64> <output-dir>"
ARCH=$1
image=$(lock_get BIBER_BUILD_IMAGE linux "$ARCH")
[ -n "$image" ] || die "no build image for linux-$ARCH in packaging/tools.lock"
mkdir -p "$2"
OUT=$(cd "$2" && pwd)
# The source is mounted read-only, the output folder is the only writable place, and the build
# runs as the caller so the files are theirs.
docker run --rm --platform "linux/$ARCH" --user "$(id -u):$(id -g)" \
  -v "$TOOLS_ROOT:/work:ro" -v "$OUT:/out" -w /work "$image" scripts/build-biber.sh /out
