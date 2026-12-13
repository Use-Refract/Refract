#!/bin/sh
# Builds biber 2.17 as a relocatable Perl tree for the host (macOS or Linux), the
# way Refract ships it: nothing is unpacked at run time and nothing is read from
# the system's Perl.
# Usage: scripts/build-biber.sh <output-dir>
# Produces <output-dir>/biber/tectonic-biber (a POSIX sh wrapper), <output-dir>/biber/perl/
# (Perl built with -Duserelocatableinc, plus biber and its modules), the licences
# in <output-dir>/biber/licenses/, and <output-dir>/source/ (perl and biber
# tarballs, for the source offer). Needs a C compiler, make, patch, tar, xz and
# curl; cpanminus is downloaded at its pinned version. On Linux build it with
# scripts/build-biber-linux.sh, which runs this script in a pinned glibc 2.28
# image, so the tree runs on any distribution from the last few years. The Docker image
# (Alpine, musl) runs it in a stage of the Dockerfile.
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
# libraries: the script fails otherwise. On macOS that is /usr/lib (libxml2
# included). On Linux libxml2 and libxslt are built here from the pinned sources
# as static libraries, so XML::LibXML and XML::LibXSLT carry them and the
# tree needs only glibc, libm, libdl, libpthread and libcrypt from the system.
#
# Windows ships the official PAR build instead (a later change), and there
# PAR_GLOBAL_TEMP must name a writable folder; here nothing needs one.
set -eu
# shellcheck source-path=SCRIPTDIR source=tools-common.sh
. "$(dirname "$0")/tools-common.sh"
[ $# -eq 1 ] || die "usage: build-biber.sh <output-dir>"
OS=$(uname -s)
case "$OS" in Darwin | Linux) ;; *) die "build-biber.sh runs on macOS or Linux" ;; esac
mkdir -p "$1"
OUT=$(cd "$1" && pwd)
ROOT=$TOOLS_ROOT
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
JOBS=$( (sysctl -n hw.ncpu || nproc) 2>/dev/null || echo 2)
umask 022
# Where the pinned libxml2 and libxslt are installed (Linux only).
DEPS="$WORK/deps"

# A minimal environment for every build step.
clean() {
  env -i HOME="$WORK/home" TMPDIR="$WORK/tmp" LANG=C LC_ALL=C PATH="/usr/bin:/bin:/usr/sbin:/sbin" \
    MACOSX_DEPLOYMENT_TARGET="$MACOSX_DEPLOYMENT_TARGET" PERL_CPANM_HOME="$WORK/cpanm" "$@"
}
mkdir -p "$WORK/home" "$WORK/tmp" "$OUT/source"

# cpanminus at its pinned version: the build then needs no cpanm on the machine.
fetch "https://cpan.metacpan.org/authors/id/M/MI/MIYAGAWA/App-cpanminus-${CPANMINUS_VERSION}.tar.gz" "$CPANMINUS_SHA256" "$WORK/cpanminus.tar.gz"
tar -xzf "$WORK/cpanminus.tar.gz" -C "$WORK"
CPANM="$WORK/App-cpanminus-${CPANMINUS_VERSION}/bin/cpanm"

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
# Linux: --as-needed for the modules' shared objects, so a library that a module's Makefile.PL asks
# for but its code never uses (XML::LibXSLT always adds -lz) does not become a dependency the user's
# system must satisfy. Configure ignores -Alddlflags on a first run (it has no default yet) and a
# second full run would derive the relocatable paths twice, so the flag is added to the config.sh
# the first run wrote, and `Configure -S` regenerates the build files from it.
# Configure also searches /usr/local whatever the PATH (Homebrew's prefix on Intel Macs): no local
# include or library paths, and no DBM modules (biber uses none; GDBM_File picked up Homebrew's gdbm).
(
  cd "$PERLSRC"
  clean sh Configure -des -Dprefix="$P" -Duserelocatableinc -Dman1dir=none -Dman3dir=none \
    -Dcc=cc -Uusethreads -Dlocincpth=' ' -Dloclibpth=' ' \
    -Dnoextensions='GDBM_File NDBM_File ODBM_File DB_File'
  if [ "$OS" = Linux ]; then
    sed -i "s/^lddlflags='\(.*\)'\$/lddlflags='\1 -Wl,--as-needed'/" config.sh
    grep -q "^lddlflags='.*-shared.*--as-needed'" config.sh || die "could not add --as-needed to lddlflags: $(grep '^lddlflags' config.sh)"
    clean sh Configure -S
  fi
  clean make -j"$JOBS"
  clean make install
)
PERL="$P/bin/perl"
VER=$("$PERL" -e 'print $^V')
echo "built Perl $VER"

# Linux: libxml2 and libxslt as static libraries, so the compiled XML modules need no
# libxml2 on the user's system. No zlib, lzma, ICU, iconv library (glibc has iconv),
# Python, crypto or plugins: biber only parses and transforms its own small XML files.
if [ "$OS" = Linux ]; then
  fetch "https://download.gnome.org/sources/libxml2/${LIBXML2_VERSION%.*}/libxml2-${LIBXML2_VERSION}.tar.xz" "$LIBXML2_SHA256" "$OUT/source/libxml2-${LIBXML2_VERSION}.tar.xz"
  fetch "https://download.gnome.org/sources/libxslt/${LIBXSLT_VERSION%.*}/libxslt-${LIBXSLT_VERSION}.tar.xz" "$LIBXSLT_SHA256" "$OUT/source/libxslt-${LIBXSLT_VERSION}.tar.xz"
  tar -xJf "$OUT/source/libxml2-${LIBXML2_VERSION}.tar.xz" -C "$WORK/src"
  tar -xJf "$OUT/source/libxslt-${LIBXSLT_VERSION}.tar.xz" -C "$WORK/src"
  (
    cd "$WORK/src/libxml2-${LIBXML2_VERSION}"
    clean sh ./configure --prefix="$DEPS" --disable-shared --enable-static --with-pic \
      --without-python --without-zlib --without-lzma --without-icu --without-readline \
      --without-http --without-modules --without-debug >/dev/null
    clean make -j"$JOBS" >/dev/null
    clean make install >/dev/null
  )
  (
    cd "$WORK/src/libxslt-${LIBXSLT_VERSION}"
    clean sh ./configure --prefix="$DEPS" --disable-shared --enable-static --with-pic \
      --with-libxml-prefix="$DEPS" --without-python --without-crypto --without-plugins \
      --without-debug --without-debugger >/dev/null
    clean make -j"$JOBS" >/dev/null
    clean make install >/dev/null
  )
fi

# biber's source, then its dependencies, then biber.
for patch in section-semicolon no-https; do
  patch -p1 -d "$BIBERSRC" <"$ROOT/packaging/biber/$patch.patch" >/dev/null
done
# cpanm's own log says why a module failed; show its end before giving up.
cpan_failed() {
  grep -n -i -B15 -e 'configure failed' -e 'build failed' -e 'test failed' -e 'install failed' "$WORK/cpanm/build.log" | tail -n 120 >&2 || true
  tail -n 20 "$WORK/cpanm/build.log" >&2 || true
  die "cpanm failed: $*"
}
# Our own Perl's bin/ first on the PATH: some distributions (Encode::HanExtra, Encode::EUCJPASCII)
# look for enc2xs there, and the system's, if any, belongs to another Perl.
BUILDPATH="$P/bin:/usr/bin:/bin:/usr/sbin:/sbin"
cpan() { clean PATH="$BUILDPATH" "$PERL" "$CPANM" --notest --quiet --mirror https://cpan.metacpan.org --mirror-only "$@" || cpan_failed "$@"; }
if [ "$OS" = Linux ]; then
  # XML::LibXML and XML::LibXSLT find libxml2 and libxslt through xml2-config and
  # xslt-config (and Alien::Libxml2, told to use the system's: ours).
  cpan_xml() { clean PATH="$DEPS/bin:$BUILDPATH" PKG_CONFIG_PATH="$DEPS/lib/pkgconfig" \
    ALIEN_INSTALL_TYPE=system "$PERL" "$CPANM" --notest --quiet --mirror https://cpan.metacpan.org --mirror-only "$@" || cpan_failed "$@"; }
  cpan_xml XML::LibXML XML::LibXSLT
fi
(
  cd "$BIBERSRC"
  cpan --installdeps .
  clean PATH="$BUILDPATH" "$PERL" Build.PL >/dev/null
  clean PATH="$BUILDPATH" "$PERL" Build install >/dev/null
)

# The CPAN distributions that went in, with the licence each declares in its META (cpanm keeps
# a MYMETA.json per distribution), listed before that metadata is dropped below. Perl's own
# modules are covered by Perl's licence.
mkdir -p "$TREE/licenses/biber"
cat >"$WORK/cpan-list.pl" <<'LISTER'
use strict;
use warnings;
use File::Find;
use JSON::PP;
my ($root, $biber, $perl) = @ARGV;
my %dist;
find(sub {
    return unless $_ eq 'MYMETA.json' && $File::Find::dir =~ m{/\.meta/[^/]+$};
    open my $fh, '<', $_ or die "$File::Find::name: $!";
    local $/;
    my $meta = decode_json(<$fh>);
    my $license = join(' OR ', @{ $meta->{license} || [] }) || 'unknown';
    $dist{"$meta->{name} $meta->{version}"} = $license;
}, $root);
die "no CPAN distribution found under $root\n" unless %dist;
print "# CPAN distributions in this biber tree (name version licence), from the META of each.\n";
print "# Licence names are those of the CPAN::Meta spec (perl_5 = the Perl licence, artistic_2 = Artistic 2.0).\n";
print "# unknown = the distribution's META declares no licence; see its page on metacpan.org.\n";
print "# Perl $perl itself: licenses/perl. biber $biber: licenses/biber/README.md.\n";
print "$_ $dist{$_}\n" for sort keys %dist;
LISTER
clean "$PERL" "$WORK/cpan-list.pl" "$P" "$BIBER_VERSION" "$PERL_VERSION" >"$TREE/licenses/biber/CPAN-MODULES.txt"
echo "$(grep -vc '^#' "$TREE/licenses/biber/CPAN-MODULES.txt") CPAN distributions, $(grep -c ' unknown$' "$TREE/licenses/biber/CPAN-MODULES.txt" || true) without a declared licence"

# The licence texts of those distributions, from the exact tarballs cpanm downloaded (kept in its work folder): each one's
# LICENSE/LICENCE/COPYING/Artistic/NOTICE files (top level, or a licenses/ folder). A distribution
# that ships none gets licenses/biber/cpan/<name-version>/NOTICE-from-metadata.txt with the licence
# its META declares and the LICENSE/COPYRIGHT section of its main module's documentation, if any
# (a "Perl 5" licence points to licenses/perl). Those without even a documented section are listed in
# licenses/biber/CPAN-LICENSE-GAPS.txt and in the build log; build-tools and tools-archive.py check
# that every distribution of CPAN-MODULES.txt has a folder with a file in it.
cat >"$WORK/cpan-licenses.pl" <<'COLLECT'
use strict;
use warnings;
use File::Find;
use File::Path qw(make_path);
use File::Copy qw(copy);
use File::Temp qw(tempdir);
my ($sources, $outdir, $list, $gaps) = @ARGV;
my %tarball;
find({ no_chdir => 1, wanted => sub {
    return unless -f $_ && m{/([^/]+)\.(?:tar\.gz|tgz|tar\.bz2|tar\.xz|zip)$};
    $tarball{$1} = $File::Find::name;
} }, $sources);
open my $in, '<', $list or die "$list: $!";
my @gap;
my $count = 0;
while (<$in>) {
    next if /^#/ || /^\s*$/;
    chomp;
    my ($name, $version, $license) = split ' ', $_, 3;
    $count++;
    (my $v = $version) =~ s/^v//;
    my ($tb) = grep { defined } map { $tarball{$_} } "$name-$version", "$name-v$v", "$name-$v";
    die "no source tarball of $name $version under $sources\n" unless $tb;
    my $tmp = tempdir(CLEANUP => 1);
    system('tar', '-xf', $tb, '-C', $tmp) == 0 or die "cannot unpack $tb\n";
    opendir my $dh, $tmp or die;
    my @top = grep { !/^\./ } readdir $dh;
    closedir $dh;
    my $root = @top == 1 && -d "$tmp/$top[0]" ? "$tmp/$top[0]" : $tmp;
    my $dest = "$outdir/$name-$version";
    make_path($dest);
    my $texts = 0;
    my $take = sub {
        my ($path, $as) = @_;
        return unless -f $path && -s $path && -s $path < 1_000_000;
        copy($path, "$dest/$as") or die "copy $path: $!";
        $texts++;
    };
    opendir $dh, $root or die;
    for my $f (sort grep { !/^\./ } readdir $dh) {
        if ($f =~ /^(?:LICEN[CS]E|LICEN[CS]ES|COPYING|COPYRIGHT|ARTISTIC|NOTICE|UNLICENSE|LGPL|GPL)(?:[-_.].*)?$/i) {
            if (-d "$root/$f") {
                opendir my $sub, "$root/$f" or die;
                $take->("$root/$f/$_", "$f-$_") for sort grep { !/^\./ } readdir $sub;
                closedir $sub;
            } else {
                $take->("$root/$f", $f);
            }
        }
    }
    closedir $dh;
    next if $texts;
    # No licence file: what the distribution's own documentation says.
    (my $rel = $name) =~ s/-/\//g;
    my ($main) = grep { -f } "$root/lib/$rel.pm", "$root/$rel.pm", "$root/lib/$rel.pod", "$root/README", "$root/README.md", "$root/README.pod";
    my $section = '';
    (my $mainrel = $main || '') =~ s{^\Q$tmp\E/[^/]+/}{};
    if ($main) {
        open my $fh, '<', $main or die;
        my $on = 0;
        while (<$fh>) {
            if (/^=head1\s+(?:COPYRIGHT|LICEN[CS]E|LICEN[CS]ING|AUTHORS?|COPYRIGHT AND LICEN[CS]E|LICEN[CS]E AND COPYRIGHT)\b/i || /^(?:#+\s*)?(?:COPYRIGHT|LICEN[CS]E)\b[ A-Z]*$/) { $on = 1; $section .= $_; next }
            if ($on && (/^=head1/ || /^=cut/)) { $on = 0 }
            $section .= $_ if $on;
        }
        close $fh;
        $section =~ s/^=(?:head\d|over|back|item|begin|end|for|pod)\b\s*//mg;
    }
    my $declared = $license eq 'perl_5' ? "perl_5: the same terms as Perl itself, that is the Artistic License or the GNU General Public License (licenses/perl/Artistic and licenses/perl/Copying)" : $license;
    open my $out, '>', "$dest/NOTICE-from-metadata.txt" or die;
    print $out "$name $version ships no licence file.\nLicence declared in its META: $declared\n";
    if ($section =~ /\S/) {
        print $out "\nFrom the documentation of its main module ($mainrel):\n\n$section";
    } else {
        print $out "\nIts documentation has no copyright or licence section either.\n";
    }
    close $out;
    $texts++;
    push @gap, "$name $version (declares: $license)" unless $section =~ /same terms|licen[cs]e|copyright|free software|distribut/i || $license eq 'perl_5';
}
open my $g, '>', $gaps or die;
print $g "# Distributions that ship no licence file; see their folder in licenses/biber/cpan/.\n";
print $g "$_\n" for @gap;
close $g;
print "$count distributions, ", scalar(@gap), " without a licence text of their own\n";
COLLECT
mkdir -p "$TREE/licenses/biber/cpan"
clean "$PERL" "$WORK/cpan-licenses.pl" "$WORK/cpanm/work" "$TREE/licenses/biber/cpan" "$TREE/licenses/biber/CPAN-MODULES.txt" "$TREE/licenses/biber/CPAN-LICENSE-GAPS.txt"
echo "licence gaps:"; grep -v '^#' "$TREE/licenses/biber/CPAN-LICENSE-GAPS.txt" || true
# biber's source has no licence file (its README says Artistic License 2.0): the standard text, as
# one of the distributions above ships it, goes next to the README.
art2=$(grep -rl 'Copyright (c) 2000-2006, The Perl Foundation' "$TREE/licenses/biber/cpan" 2>/dev/null | head -n 1 || true)
if [ -n "$art2" ] && grep -q 'The Artistic License 2.0' "$art2"; then
  # Without the distribution's own copyright line in front of it.
  sed -n '/^[[:space:]]*The Artistic License 2\.0[[:space:]]*$/,$p' "$art2" >"$TREE/licenses/biber/Artistic-2.0.txt"
  [ -s "$TREE/licenses/biber/Artistic-2.0.txt" ] || die "could not cut the Artistic License 2.0 text out of $art2"
else
  echo "warning: no distribution ships the Artistic License 2.0 text (biber's licence): gap" >&2
fi

# Only what running biber needs.
find "$P" -type d -name .meta -prune -exec rm -r {} +
find "$P" -name CORE -type d -prune -exec rm -rf {} +
find "$P" \( -name '*.pod' -o -name '*.a' -o -name '*.bs' -o -name '.packlist' -o -name '*.h' \) -type f -delete
find "$P/bin" -type f ! -name perl ! -name biber -delete
rm -rf "$P/man" "$P/share"
find "$P" -type d -empty -delete

# No symbolic links (Refract refuses a tool tree that has one), nothing group- or world-writable.
[ -z "$(find "$P" -type l)" ] || die "symbolic links in the Perl tree: $(find "$P" -type l | head -3)"
chmod -R u+rwX,go+rX,go-w "$TREE"
# Linux: the debug symbols are most of the size of the compiled modules (HanExtra alone is 11 MB).
if [ "$OS" = Linux ]; then
  find "$P" -type f \( -name '*.so' -o -name perl \) -exec strip --strip-unneeded {} +
fi

cat >"$TREE/tectonic-biber" <<'WRAPPER'
#!/bin/sh
# Refract: Tectonic runs this program for biblatex. It runs the Perl tree next to
# it with the environment that could change which modules it loads removed.
# Shell built-ins only: the PATH Tectonic gives it may hold nothing but this folder.
case $0 in */*) d=${0%/*} ;; *) d=. ;; esac
d=$(cd "$d" && pwd -P) || exit 1
unset PERL5LIB PERLLIB PERL5OPT PERL5DB PERL_UNICODE PERL_MB_OPT PERL_MM_OPT PERL_HASH_SEED
exec "$d/perl/bin/perl" "$d/perl/bin/biber" "$@"
WRAPPER
chmod 755 "$TREE/tectonic-biber"

# Licences: Perl is the Artistic License or the GPL (its Copying and Artistic), biber is the
# Artistic License 2.0 (stated in its README, which has no separate licence file), libxml2
# and libxslt are MIT. The CPAN distributions are listed with their licences in
# licenses/biber/CPAN-MODULES.txt. scripts/build-tools.sh moves licenses/ into the archive's.
mkdir -p "$TREE/licenses/perl"
cp "$PERLSRC/Copying" "$PERLSRC/Artistic" "$TREE/licenses/perl/"
cp "$BIBERSRC/README.md" "$TREE/licenses/biber/README.md"
if [ "$OS" = Linux ]; then
  mkdir -p "$TREE/licenses/libxml2" "$TREE/licenses/libxslt"
  cp "$WORK/src/libxml2-${LIBXML2_VERSION}/Copyright" "$TREE/licenses/libxml2/Copyright"
  cp "$WORK/src/libxslt-${LIBXSLT_VERSION}/Copyright" "$TREE/licenses/libxslt/Copyright"
fi

# Every compiled file may link only what the system provides.
bad=""
while IFS= read -r f; do
  if [ "$OS" = Darwin ]; then
    libs=$(otool -L "$f" | tail -n +2 | awk '{print $1}' | grep -v -e '^/usr/lib/' -e '^/System/Library/' || true)
  else
    libs=$(ldd "$f" 2>/dev/null | awk '{print $1}' | grep -v -e '^linux-vdso' -e '^/lib' -e '^/usr/lib' \
      -e '^libc\.so' -e '^libm\.so' -e '^libdl\.so' -e '^libpthread\.so' -e '^libcrypt\.so' -e '^libutil\.so' \
      -e '^libresolv\.so' -e '^librt\.so' -e '^ld-linux' -e '^libc\.musl-' || true)
  fi
  # shellcheck disable=SC2086  # one library per word
  [ -z "$libs" ] || bad="$bad
$f:$(printf ' %s' $libs)"
done <<EOF2
$(find "$P" -type f \( -name '*.bundle' -o -name '*.so' -o -name '*.dylib' -o -name perl \))
EOF2
[ -z "$bad" ] || die "these link libraries the system may not have:$bad"

# Linux: nothing may need a newer glibc than the image's (BIBER_GLIBC_MAX), or the tree would
# refuse to start on the older systems it is meant for.
if [ "$OS" = Linux ]; then
  if command -v objdump >/dev/null 2>&1; then
    newest=$(find "$P" -type f \( -name '*.so' -o -name perl \) -exec objdump -T {} + 2>/dev/null |
      grep -o 'GLIBC_[0-9][0-9.]*' | sed 's/^GLIBC_//' | sort -V | tail -n 1)
    echo "newest glibc symbol needed: ${newest:-none} (allowed: $BIBER_GLIBC_MAX)"
    [ "$(printf '%s\n%s\n' "${newest:-0}" "$BIBER_GLIBC_MAX" | sort -V | tail -n 1)" = "$BIBER_GLIBC_MAX" ] ||
      die "the tree needs glibc $newest, newer than $BIBER_GLIBC_MAX: build it with scripts/build-biber-linux.sh"
  else
    echo "warning: objdump is missing, the glibc version the tree needs was not checked" >&2
  fi
fi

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
