#!/bin/sh
# Package an already-built Linux CLI with the bundled tools of its tools archive (tools.yml).
# Usage: sh scripts/package-deb.sh v0.1.2 amd64 dist/refract-v0.1.2-linux-amd64/bin/refract dist dist/refract-tools-v0.1.2-linux-amd64.tar.gz
# Layout: /usr/bin/refract and /usr/libexec/refract/ (the tools; <exe dir>/../libexec/refract is where
# internal/tools looks), all owned by root and not writable by others, which Refract's trust check requires.
# No maintainer scripts: nothing is created, enabled or started at install, and removal leaves the data folder.
set -eu
tag=$1
arch=$2
binary=$3
out=$4
tools=$5
here=$(cd "$(dirname "$0")/.." && pwd)
case "$tag" in v[0-9]*) ;; *) echo "Expected a version tag starting with v" >&2; exit 1 ;; esac
case "$arch" in amd64|arm64) ;; *) echo "Unsupported architecture: $arch" >&2; exit 1 ;; esac
# Debian sorts prereleases before the final version.
version=$(printf '%s' "${tag#v}" | sed 's/-/~/')
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/usr/bin" "$work/usr/libexec/refract" "$work/usr/share/doc/refract" \
  "$work/usr/share/applications" "$work/usr/share/icons/hicolor/512x512/apps" \
  "$work/usr/share/icons/hicolor/192x192/apps" "$work/usr/lib/systemd/user" "$work/DEBIAN" "$out"
install -m 755 "$binary" "$work/usr/bin/refract"
# The tools archive as it is (tectonic, synctex, rg, biber/, tex-seed/, licenses/, manifest): modes kept
# for the executables, nothing writable by group or others.
tar -xzf "$tools" -C "$work/usr/libexec/refract" --no-same-owner --no-same-permissions
chmod -R go-w,a+rX "$work/usr/libexec/refract"
chmod 755 "$work/usr/libexec/refract"
# biber (a Perl tree, optional at run time) is required in the archive: biblatex documents need it.
for tool in tectonic synctex rg biber/tectonic-biber biber/perl/bin/perl; do
  [ -x "$work/usr/libexec/refract/$tool" ] || { echo "The tools archive has no executable $tool" >&2; exit 1; }
done
install -m 644 LICENSE "$work/usr/share/doc/refract/copyright"
install -m 644 README.md "$work/usr/share/doc/refract/README.md"
install -m 644 "$here/packaging/linux/refract.desktop" "$work/usr/share/applications/refract.desktop"
install -m 644 "$here/packaging/linux/refract-512.png" "$work/usr/share/icons/hicolor/512x512/apps/refract.png"
install -m 644 "$here/packaging/linux/refract-192.png" "$work/usr/share/icons/hicolor/192x192/apps/refract.png"
install -m 644 "$here/packaging/linux/refract.service" "$work/usr/lib/systemd/user/refract.service"
cat > "$work/DEBIAN/control" <<CONTROL
Package: refract
Version: $version
Architecture: $arch
Maintainer: Daniel Villalobos <ponytojas@users.noreply.github.com>
Section: utils
Priority: optional
Depends: git
Homepage: https://github.com/Use-Refract/Refract
Description: Self-hosted LaTeX workspace with an AI assistant
 Refract with its own LaTeX compiler (Tectonic), SyncTeX, ripgrep and biber
 (a private Perl tree for biblatex): no LaTeX or Perl installation is
 needed. Start "Refract (browser)" from the applications menu, or run
 refract local, to work on this computer in your browser; your projects
 stay in ~/.local/share/refract. Git comes from the system.
 .
 Also provides refract login (sign in to ChatGPT on this computer) and the
 server commands. A systemd user unit, refract.service, is installed but not
 enabled. Removing the package keeps your data.
CONTROL
# Folders 0755 whatever the umask, the staging folder included (it becomes /).
find "$work" -type d -exec chmod 755 {} +
dpkg-deb --root-owner-group -Zxz --build "$work" "$out/refract_${version}_${arch}.deb"
