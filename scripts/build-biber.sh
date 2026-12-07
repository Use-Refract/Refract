#!/bin/sh
# Builds biber 2.17 as a relocatable Perl tree for the host (macOS or Linux), the
# way Refract ships it: nothing is unpacked at run time and nothing is read from
# the system's Perl.
# Usage: scripts/build-biber.sh <output-dir>
# Produces <output-dir>/biber/tectonic-biber (a POSIX sh wrapper), <output-dir>/biber/perl/
# (Perl built with -Duserelocatableinc, plus biber and its modules), the licences
# in <output-dir>/biber/licenses/, and <output-dir>/source/ (perl and biber
# tarballs, for the source offer). Needs cpanm (cpanminus) on the PATH, a C
# compiler, make and curl.
#
# Choices: Tectonic runs a program named tectonic-biber found on its PATH, so the
# wrapper has that name and lives in a folder of its own: that folder, and only
# it, is put on Tectonic's PATH. biber 2.17 is built from its source tag with
# packaging/biber/*.patch (a missing ";" that Perl 5.40 refuses, and no https
# stack: biber then cannot fetch remote .bib files, which drops OpenSSL and the CA
# bundle). Modules come from cpan.metacpan.org (--mirror-only); each dependency is
# not yet pinned by hash (see packaging/README.md). The build runs with a minimal
# PATH so Homebrew's or MacPorts' libraries (libthai for Unicode::LineBreak,
# OpenSSL) can't be picked up, and every compiled module must link only system
# libraries: the script fails otherwise.
#
# Windows ships the official PAR build instead (a later change), and there
# PAR_GLOBAL_TEMP must name a writable folder; here nothing needs one.
set -eu
# shellcheck source-path=SCRIPTDIR source=tools-common.sh
. "$(dirname "$0")/tools-common.sh"
[ $# -eq 1 ] || die "usage: build-biber.sh <output-dir>"
OS=$(uname -s)
case "$OS" in Darwin | Linux) ;; *) die "build-biber.sh runs on macOS or Linux" ;; esac
CPANM=$(command -v cpanm) || die "cpanm (cpanminus) is needed: brew install cpanminus, or apt install cpanminus"
mkdir -p "$1"
OUT=$(cd "$1" && pwd)
ROOT=$TOOLS_ROOT
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
JOBS=$( (sysctl -n hw.ncpu || nproc) 2>/dev/null || echo 2)
umask 022

# A minimal environment for every build step.
clean() {
  env -i HOME="$WORK/home" TMPDIR="$WORK/tmp" LANG=C LC_ALL=C PATH="/usr/bin:/bin:/usr/sbin:/sbin" \
    MACOSX_DEPLOYMENT_TARGET="$MACOSX_DEPLOYMENT_TARGET" PERL_CPANM_HOME="$WORK/cpanm" "$@"
}
mkdir -p "$WORK/home" "$WORK/tmp" "$OUT/source"

fetch "https://www.cpan.org/src/5.0/perl-${PERL_VERSION}.tar.xz" "$PERL_SOURCE_SHA256" "$OUT/source/perl-${PERL_VERSION}.tar.xz"
fetch "https://github.com/plk/biber/archive/refs/tags/v${BIBER_VERSION}.tar.gz" "$BIBER_SOURCE_SHA256" "$OUT/source/biber-${BIBER_VERSION}.tar.gz"
mkdir -p "$WORK/src"
tar -xJf "$OUT/source/perl-${PERL_VERSION}.tar.xz" -C "$WORK/src"
tar -xzf "$OUT/source/biber-${BIBER_VERSION}.tar.gz" -C "$WORK/src"
PERLSRC="$WORK/src/perl-${PERL_VERSION}"
BIBERSRC="$WORK/src/biber-${BIBER_VERSION}"

TREE="$WORK/stage/biber"
P="$TREE/perl"
mkdir -p "$TREE"

# Perl: @INC entries are relative to the executable (-Duserelocatableinc), so the
# folder can be moved. No manual pages, no threads (biber needs neither).
(
  cd "$PERLSRC"
  clean sh Configure -des -Dprefix="$P" -Duserelocatableinc -Dman1dir=none -Dman3dir=none \
    -Dcc=cc -Uusethreads
  clean make -j"$JOBS"
  clean make install
)
PERL="$P/bin/perl"
VER=$("$PERL" -e 'print $^V')
echo "built Perl $VER"

# biber's source, then its dependencies, then biber.
for patch in section-semicolon no-https; do
  patch -p1 -d "$BIBERSRC" <"$ROOT/packaging/biber/$patch.patch" >/dev/null
done
(
  cd "$BIBERSRC"
  clean "$PERL" "$CPANM" --notest --quiet --mirror https://cpan.metacpan.org --mirror-only --installdeps .
  clean "$PERL" Build.PL >/dev/null
  clean "$PERL" Build install >/dev/null
)

# Only what running biber needs.
find "$P" -name CORE -type d -prune -exec rm -rf {} +
find "$P" \( -name '*.pod' -o -name '*.a' -o -name '*.bs' -o -name '.packlist' -o -name '*.h' \) -type f -delete
find "$P/bin" -type f ! -name perl ! -name biber -delete
rm -rf "$P/man" "$P/share"
find "$P" -type d -empty -delete

# No symbolic links (Refract refuses a tool tree that has one), nothing group- or world-writable.
[ -z "$(find "$P" -type l)" ] || die "symbolic links in the Perl tree: $(find "$P" -type l | head -3)"
chmod -R u+rwX,go+rX,go-w "$TREE"

cat >"$TREE/tectonic-biber" <<'WRAPPER'
#!/bin/sh
# Refract: Tectonic runs this program for biblatex. It runs the Perl tree next to
# it with the environment that could change which modules it loads removed.
d=$(cd "$(dirname "$0")" && pwd -P) || exit 1
unset PERL5LIB PERLLIB PERL5OPT PERL5DB PERL_UNICODE PERL_MB_OPT PERL_MM_OPT PERL_HASH_SEED
exec "$d/perl/bin/perl" "$d/perl/bin/biber" "$@"
WRAPPER
chmod 755 "$TREE/tectonic-biber"

# Licences: Perl and biber are Artistic 2.0 or GPL; each CPAN module keeps its own
# licence in the source of its distribution (listed by the build, not shipped yet).
mkdir -p "$TREE/licenses"
cp "$PERLSRC/Copying" "$PERLSRC/Artistic" "$TREE/licenses/"
for f in LICENSE COPYING README.md; do [ -f "$BIBERSRC/$f" ] && cp "$BIBERSRC/$f" "$TREE/licenses/biber-$f"; done

# Every compiled file may link only what the system provides.
bad=""
while IFS= read -r f; do
  if [ "$OS" = Darwin ]; then
    libs=$(otool -L "$f" | tail -n +2 | awk '{print $1}' | grep -v -e '^/usr/lib/' -e '^/System/Library/' || true)
  else
    libs=$(ldd "$f" 2>/dev/null | awk '{print $1}' | grep -v -e '^linux-vdso' -e '^/lib' -e '^/usr/lib' \
      -e '^libc\.so' -e '^libm\.so' -e '^libdl\.so' -e '^libpthread\.so' -e '^libcrypt\.so' -e '^libutil\.so' \
      -e '^libresolv\.so' -e '^librt\.so' -e '^ld-linux' -e '^libz\.so' || true)
  fi
  # shellcheck disable=SC2086  # one library per word
  [ -z "$libs" ] || bad="$bad
$f:$(printf ' %s' $libs)"
done <<EOF2
$(find "$P" -type f \( -name '*.bundle' -o -name '*.so' -o -name '*.dylib' -o -name perl \))
EOF2
[ -z "$bad" ] || die "these link libraries the system may not have:$bad"

# Smoke test: run it from a copy in another folder, with no Perl and nothing else on the PATH.
SMOKE="$WORK/moved/biber"
mkdir -p "$WORK/moved"
cp -R "$TREE" "$SMOKE"
got=$(env -i HOME="$WORK/home" PATH=/usr/bin:/bin "$SMOKE/tectonic-biber" --version 2>&1) || die "biber does not run: $got"
case "$got" in *"biber version: ${BIBER_VERSION}"*) ;; *) die "unexpected biber --version: $got" ;; esac
echo "$got"

rm -rf "$OUT/biber"
cp -R "$TREE" "$OUT/biber"
echo "biber ${BIBER_VERSION} ready in $OUT/biber ($(du -sh "$OUT/biber" | cut -f1))"
