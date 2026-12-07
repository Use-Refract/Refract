#!/bin/sh
# Runs the biber inside a built Refract.app, the way Refract does: `tectonic-biber --version`,
# then the TeX seed's biblatex document compiled with the app's own Tectonic (only the biber
# folder on its PATH, the seed as its cache, nothing downloaded). Fails if Perl can't load its
# modules (library validation after signing, see sign-app.sh) or a citation stays undefined.
#
# Usage: macos/smoke-biber.sh <Refract.app>
set -eu
[ $# -eq 1 ] && [ -d "$1/Contents" ] || { echo "usage: smoke-biber.sh <Refract.app>" >&2; exit 2; }
ROOT=$(cd "$(dirname "$0")/.." && pwd)
L=$(cd "$1" && pwd)/Contents/Resources/Server/libexec/refract
fail() { echo "smoke-biber: $*" >&2; exit 1; }
[ -x "$L/biber/tectonic-biber" ] || fail "no biber in $L"

got=$(env -i PATH=/usr/bin:/bin "$L/biber/tectonic-biber" --version 2>&1) || fail "tectonic-biber --version failed: $got"
case "$got" in *"biber version:"*) ;; *) fail "unexpected tectonic-biber --version: $got" ;; esac
echo "smoke-biber: $got"

URL=$(python3 -I "$ROOT/scripts/tex-seed.py" verify "$L/tex-seed") || exit 1
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/home" "$WORK/proj"
cp -R "$L/tex-seed/cache" "$WORK/cache"
chmod -R u+w "$WORK/cache"
cp "$ROOT"/packaging/tex-seed/documents/biblatex/* "$WORK/proj/"
mkdir "$WORK/proj/.out"
(cd "$WORK/proj" && env -i PATH="$L/biber" HOME="$WORK/home" TECTONIC_CACHE_DIR="$WORK/cache" \
  "$L/tectonic" main.tex --outdir .out --keep-logs --untrusted --only-cached --bundle "$URL") >"$WORK/log" 2>&1 \
  || { cat "$WORK/log" >&2; fail "the biblatex document did not compile with the app's Tectonic"; }
[ "$(head -c 4 "$WORK/proj/.out/main.pdf")" = "%PDF" ] || fail "no PDF"
grep -q 'Output to main.bbl' "$WORK/proj/.out/main.blg" 2>/dev/null || { cat "$WORK/log" >&2; fail "biber did not run"; }
if grep -q -e 'undefined' -e 'Please (re)run Biber' "$WORK/proj/.out/main.log" 2>/dev/null; then fail "citations are undefined"; fi
echo "smoke-biber: biblatex document compiled, citations resolved"
