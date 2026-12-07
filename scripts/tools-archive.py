"""Manifest and packaging check of a tools archive (see packaging/README.md).

  tools-archive.py manifest <stage-dir> <os> <arch> <tag>   writes <stage>/tools-manifest.json
  tools-archive.py check <archive> <os> <arch>              fails if a tool, licence or the manifest is missing
  tools-archive.py package <file> <tag> <arch>              checks a release package with the tools: the Windows zip
                                                            (refract.exe + the tools), or the Linux .tar.gz / .deb
  tools-archive.py release <dist-dir> <tag>                 checks every target's archive of a release
  tools-archive.py gaps <tag>                               lists the targets that have no archive

The archive is extracted into <exe dir>/../libexec/refract/ (macOS, Linux) or next to
the executable (Windows). Versions and sources come from packaging/tools.lock only.
"""

import hashlib
import io
import json
import sys
import tarfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / "packaging" / "tools.lock"
# The licence files the TeX seed needs (scripts/tex-seed.py writes and checks it).
SEED_LICENSES = ROOT / "packaging" / "tex-seed" / "licenses.txt"
MANIFEST = "tools-manifest.json"
TARGETS = [
    ("darwin", "arm64"),
    ("darwin", "amd64"),
    ("linux", "arm64"),
    ("linux", "amd64"),
    ("windows", "amd64"),
]
# The biber files that must be executable (the wrapper Tectonic runs, and the Perl it runs).
BIBER_EXECUTABLES = ("biber/tectonic-biber", "biber/perl/bin/perl")
# Targets with no archive, and why. Reported by the release; never advertised.
GAPS = {
    ("windows", "arm64"): "upstream Tectonic publishes no Windows arm64 build",
}


def load_lock(path=LOCK):
    values = {}
    for line in Path(path).read_text().splitlines():
        line = line.strip()
        if line and not line.startswith("#"):
            key, _, value = line.partition("=")
            values[key] = value
    return values


def hash_file_name(url):
    """Tectonic's name for a bundle URL in bundles/hashes/ (same as scripts/tex-seed.py)."""
    return url.replace(":", ",58,").replace("/", ",47,")


def required(os_name, arch):
    """Relative paths that must exist in the archive of a target."""
    lock = load_lock()
    exe = ".exe" if os_name == "windows" else ""
    files = [
        f"tectonic{exe}",
        f"synctex{exe}",
        f"rg{exe}",
        MANIFEST,
        "licenses/tectonic/LICENSE",
        "licenses/ripgrep/COPYING",
        "licenses/ripgrep/LICENSE-MIT",
        "licenses/ripgrep/UNLICENSE",
        "licenses/synctex/LICENSE",
        "licenses/zlib/LICENSE",
        # The TeX seed (scripts/tex-seed.py): the cache fragment and its licences.
        "tex-seed/seed.json",
        f"tex-seed/cache/bundles/hashes/{hash_file_name(lock['TECTONIC_BUNDLE_URL'])}",
        f"tex-seed/cache/bundles/data/{lock['TECTONIC_BUNDLE_DIGEST']}.index",
        "licenses/tex/NOTICE.md",
    ]
    seed_prefixes = [f"tex-seed/cache/bundles/data/{lock['TECTONIC_BUNDLE_DIGEST']}/", "licenses/tex/"]
    if os_name in ("darwin", "linux"):
        # biber 2.17 as a relocatable Perl tree (scripts/build-biber.sh). It is optional at run time
        # but required here: a release without it would break every biblatex document. Windows
        # ships the official PAR build in a later change.
        files += [
            *BIBER_EXECUTABLES,
            "biber/perl/bin/biber",
            "licenses/biber/README.md",
            "licenses/biber/CPAN-MODULES.txt",
            "licenses/perl/Copying",
            "licenses/perl/Artistic",
        ]
        seed_prefixes.append("biber/perl/lib/")
        if os_name == "linux":
            files += ["licenses/libxml2/Copyright", "licenses/libxslt/Copyright"]
    if os_name == "darwin":
        files += [
            "git/bin/git",
            "git/libexec/git-core/git",
            # HTTPS remotes (push, pull), built against macOS's libcurl; git-remote-https links to it.
            "git/libexec/git-core/git-remote-http",
            "licenses/git/COPYING",
            "licenses/git/LGPL-2.1",
            "licenses/git/SOURCE-OFFER.txt",
            f"licenses/git/source/git-{lock['GIT_VERSION']}.tar.xz",
            "licenses/git/source/build-git-macos.sh",
        ]
        prefixes = ["git/share/git-core/templates/"]
    elif os_name == "windows":
        # MinGit keeps its own tree: git.exe finds sh.exe and the helpers relative to it.
        files += [
            "git/cmd/git.exe",
            "git/ucrt64/bin/git.exe",
            "git/usr/bin/sh.exe",
            # HTTPS remotes: MinGit's Schannel libcurl, found through cmd/git.exe's PATH.
            "git/ucrt64/bin/git-remote-https.exe",
            "licenses/git/LICENSE.txt",
            "licenses/git/package-versions.txt",
            "licenses/git/SOURCE-OFFER.txt",
        ]
        prefixes = ["git/ucrt64/libexec/git-core/", "git/ucrt64/share/git-core/templates/"]
    else:
        prefixes = []
    return files, prefixes + seed_prefixes


def components(os_name, arch):
    lock = load_lock()
    names = {
        "tectonic": {
            "version": lock["TECTONIC_VERSION"],
            "source": "https://github.com/tectonic-typesetting/tectonic/releases/tag/tectonic%40" + lock["TECTONIC_VERSION"],
            "sha256": lock.get(f"TECTONIC_SHA256_{os_name}_{arch}", ""),
            "license": "MIT",
        },
        "ripgrep": {
            "version": lock["RIPGREP_VERSION"],
            "source": "https://github.com/BurntSushi/ripgrep/releases/tag/" + lock["RIPGREP_VERSION"],
            "sha256": lock.get(f"RIPGREP_SHA256_{os_name}_{arch}", ""),
            "license": "MIT OR Unlicense",
        },
        "synctex": {
            "version": lock["SYNCTEX_COMMIT"],
            "source": lock["SYNCTEX_REPO"] + "#" + lock["SYNCTEX_COMMIT"],
            "sha256": "",
            "license": "MIT",
        },
        "zlib": {
            "version": lock["ZLIB_VERSION"],
            "source": "https://github.com/madler/zlib/releases/tag/v" + lock["ZLIB_VERSION"],
            "sha256": lock["ZLIB_SHA256"],
            "license": "Zlib",
        },
        "tex-seed": {
            "version": "TeX Live 2022 (" + lock["TECTONIC_BUNDLE_URL"].rsplit("/", 1)[-1] + ")",
            "source": lock["TECTONIC_BUNDLE_URL"],
            "sha256": lock["TECTONIC_BUNDLE_DIGEST"],
            "license": "various free licences, per file (licenses/tex/NOTICE.md)",
        },
    }
    if os_name in ("darwin", "linux"):
        names["biber"] = {
            "version": lock["BIBER_VERSION"],
            "source": f"https://github.com/plk/biber/archive/refs/tags/v{lock['BIBER_VERSION']}.tar.gz",
            "sha256": lock["BIBER_SOURCE_SHA256"],
            "license": "Artistic-2.0 (with its CPAN modules: licenses/biber/CPAN-MODULES.txt)",
        }
        names["perl"] = {
            "version": lock["PERL_VERSION"],
            "source": f"https://www.cpan.org/src/5.0/perl-{lock['PERL_VERSION']}.tar.xz",
            "sha256": lock["PERL_SOURCE_SHA256"],
            "license": "Artistic-1.0-Perl OR GPL-1.0-or-later",
        }
    if os_name == "linux":
        for name, key, host, license in (("libxml2", "LIBXML2", "libxml2", "MIT"), ("libxslt", "LIBXSLT", "libxslt", "MIT")):
            version = lock[f"{key}_VERSION"]
            names[name] = {
                "version": version,
                "source": f"https://download.gnome.org/sources/{host}/{version.rpartition('.')[0]}/{host}-{version}.tar.xz",
                "sha256": lock[f"{key}_SHA256"],
                "license": license,
            }
    if os_name == "darwin":
        names["git"] = {
            "version": lock["GIT_VERSION"],
            "source": f"https://mirrors.edge.kernel.org/pub/software/scm/git/git-{lock['GIT_VERSION']}.tar.xz",
            "sha256": lock["GIT_SOURCE_SHA256"],
            "license": "GPL-2.0-only (and LGPL-2.1)",
        }
    elif os_name == "windows":
        names["git"] = {
            "version": lock["MINGIT_VERSION"],
            "source": "https://github.com/git-for-windows/git/releases/tag/" + lock["MINGIT_TAG"],
            "sha256": lock.get(f"MINGIT_SHA256_{os_name}_{arch}", ""),
            "license": "GPL-2.0-only and the licences of the bundled MSYS2 components (licenses/git)",
        }
    return names


def sha256_file(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def manifest(stage, os_name, arch, tag):
    stage = Path(stage)
    files = {}
    for path in sorted(stage.rglob("*")):
        if path.is_file() and not path.is_symlink() and path.name != MANIFEST:
            files[path.relative_to(stage).as_posix()] = sha256_file(path)
    data = {
        "schema": 1,
        "release": tag,
        "os": os_name,
        "arch": arch,
        "components": components(os_name, arch),
        "files": files,
    }
    (stage / MANIFEST).write_text(json.dumps(data, indent=2, sort_keys=True) + "\n")


# What a Windows release zip holds besides the tools archive's files (scripts/package-windows.py).
PACKAGE_OWN = ("refract.exe", "Refract.cmd", "README.md", "LICENSE")


def open_tar(path):
    """The tar of a .tar.gz, or the payload (data.tar.*) of a .deb, which is an ar archive."""
    path = Path(path)
    if path.suffix != ".deb":
        return tarfile.open(path)
    data = path.read_bytes()
    if data[:8] != b"!<arch>\n":
        raise ValueError(f"{path.name} is not a .deb")
    pos = 8
    while pos + 60 <= len(data):
        name = data[pos:pos + 16].decode().strip().rstrip("/")
        size = int(data[pos + 48:pos + 58])
        body = data[pos + 60:pos + 60 + size]
        if name.startswith("data.tar"):
            return tarfile.open(fileobj=io.BytesIO(body))
        pos += 60 + size + size % 2
    raise ValueError(f"{path.name} has no data.tar")


def read_archive(path, prefix=""):
    """Returns {relative path: (sha256, executable)}, skipping directories and symlinks.
    With a prefix (the folder of a release package) only files under it are read, without it."""
    path = Path(path)
    found = {}
    if path.suffix == ".zip":
        with zipfile.ZipFile(path) as archive:
            for info in archive.infolist():
                if not info.is_dir() and info.filename.startswith(prefix):
                    found[info.filename[len(prefix):]] = (hashlib.sha256(archive.read(info)).hexdigest(), True)
    else:
        with open_tar(path) as archive:
            for member in archive:
                if member.isfile():
                    name = member.name[2:] if member.name.startswith("./") else member.name
                    if not name.startswith(prefix):
                        continue
                    digest = hashlib.sha256(archive.extractfile(member).read()).hexdigest()
                    found[name[len(prefix):]] = (digest, bool(member.mode & 0o111))
    return found


def check(archive, os_name, arch, prefix="", own=()):
    """Returns the list of problems; empty when the archive is complete. A release zip passes its
    folder as prefix and the files that are its own (not the tools archive's) as own."""
    if (os_name, arch) in GAPS:
        return [f"{os_name}-{arch} has no tools archive: {GAPS[(os_name, arch)]}"]
    problems = []
    found = read_archive(archive, prefix)
    for rel in own:
        if found.pop(rel, None) is None:
            problems.append(f"missing {rel}")
    files, prefixes = required(os_name, arch)
    for rel in files:
        if rel not in found:
            problems.append(f"missing {rel}")
    for folder in prefixes:
        if not any(name.startswith(folder) for name in found):
            problems.append(f"missing {folder}")
    for rel in files[:3] + [rel for rel in BIBER_EXECUTABLES if rel in files]:
        if rel in found and not found[rel][1]:
            problems.append(f"{rel} is not executable")
    if os_name == "darwin":
        for rel in ("git/bin/git", "git/libexec/git-core/git-remote-http"):
            if rel in found and not found[rel][1]:
                problems.append(f"{rel} is not executable")
    if MANIFEST in found:
        with tarfile_or_zip_member(archive, prefix + MANIFEST) as handle:
            data = json.load(handle)
        expected = components(os_name, arch)
        if (data.get("os"), data.get("arch")) != (os_name, arch):
            problems.append("manifest is for another target")
        for name, component in expected.items():
            got = data.get("components", {}).get(name)
            if not got:
                problems.append(f"manifest lacks {name}")
            elif got != component:
                problems.append(f"manifest {name} does not match packaging/tools.lock")
        # Every file, not only the required ones: nothing changed, added or dropped after the build.
        listed = data.get("files", {})
        for rel, (digest, _) in sorted(found.items()):
            if rel == MANIFEST:
                continue
            if rel not in listed:
                problems.append(f"{rel} is not in the manifest")
            elif listed[rel] != digest:
                problems.append(f"manifest checksum of {rel} does not match")
        for rel in sorted(set(listed) - set(found)):
            problems.append(f"manifest lists {rel}, which is not in the archive")
    problems += check_seed_licenses(archive, found, prefix)
    problems += check_cpan_licenses(archive, found, prefix)
    return problems


def check_linux_package(archive, tag, arch):
    """Problems of a Linux package: the tarball (refract-<tag>-linux-<arch>/bin/refract, libexec/refract/
    = the tools archive) or the .deb (usr/bin/refract, usr/libexec/refract/). Both put the tools where
    internal/tools looks: <exe dir>/../libexec/refract/, and everything must pass its trust check
    (not writable by group or others; in the .deb owned by root)."""
    deb = Path(archive).suffix == ".deb"
    base = "usr/" if deb else f"refract-{tag}-linux-{arch}/"
    problems = check(archive, "linux", arch, base + "libexec/refract/")
    found = read_archive(archive, "")
    for rel in ("bin/refract",) + (() if deb else ("README.md", "LICENSE")):
        full = base + rel
        if full not in found:
            problems.append(f"missing {full}")
        elif rel == "bin/refract" and not found[full][1]:
            problems.append(f"{full} is not executable")
    if deb:
        for rel in ("usr/lib/systemd/user/refract.service", "usr/share/applications/refract.desktop",
                    "usr/share/icons/hicolor/512x512/apps/refract.png"):
            if rel not in found:
                problems.append(f"missing {rel}")
    with open_tar(archive) as tf:
        for member in tf:
            name = member.name[2:] if member.name.startswith("./") else member.name
            if not deb and name and not name.startswith(base.rstrip("/")):
                problems.append(f"{name} is not under {base}")
            if member.mode & 0o022:
                problems.append(f"{name} is writable by group or others")
            if deb and (member.uid, member.gid) != (0, 0):
                problems.append(f"{name} is not owned by root")
    return problems


def check_package(archive, tag, arch):
    """Problems of a release package. Linux: see check_linux_package. Windows zip: Windows amd64: refract.exe, Refract.cmd and the whole tools
    archive in the one folder. Windows arm64 has no tools archive, so its zip is the CLI alone."""
    if str(archive).endswith((".deb", ".tar.gz")):
        return check_linux_package(archive, tag, arch)
    name = f"refract-{tag}-windows-{arch}"
    prefix = name + "/"
    if (("windows", arch)) in GAPS:
        with zipfile.ZipFile(archive) as zf:
            names = set(zf.namelist())
        problems = [f"missing {rel}" for rel in ("refract.exe", "README.md", "LICENSE") if prefix + rel not in names]
        problems += [f"{n} is not under {prefix}" for n in sorted(names) if not n.startswith(prefix)]
        if prefix + "Refract.cmd" in names:
            problems.append("Refract.cmd belongs in a package with tools: it runs refract local, which needs them")
        return problems
    problems = check(archive, "windows", arch, prefix, PACKAGE_OWN)
    with zipfile.ZipFile(archive) as zf:
        problems += [f"{n} is not under {prefix}" for n in zf.namelist() if not n.startswith(prefix)]
    return problems


def check_seed_licenses(archive, found, prefix=""):
    """The licence files the seed needs (seed.json "licenses", which must equal the committed
    packaging/tex-seed/licenses.txt) are in the archive with those checksums."""
    if "tex-seed/seed.json" not in found:
        return []  # reported as missing above
    with tarfile_or_zip_member(archive, prefix + "tex-seed/seed.json") as handle:
        listed = json.load(handle).get("licenses")
    if not isinstance(listed, dict) or not listed:
        return ["tex-seed/seed.json lists no licence files"]
    committed = {}
    for line in SEED_LICENSES.read_text().splitlines():
        if line.strip():
            digest, _, rel = line.partition("  ")
            committed[rel] = digest
    problems = []
    if listed != committed:
        problems.append("tex-seed/seed.json licence files differ from packaging/tex-seed/licenses.txt")
    for rel, digest in sorted(listed.items()):
        if rel not in found:
            problems.append(f"missing {rel} (a licence of the TeX seed)")
        elif found[rel][0] != digest:
            problems.append(f"{rel} does not match its checksum in tex-seed/seed.json")
    return problems


CPAN_MODULES = "licenses/biber/CPAN-MODULES.txt"
CPAN_LICENSES = "licenses/biber/cpan/"


def check_cpan_licenses(archive, found, prefix=""):
    """Every CPAN distribution listed in licenses/biber/CPAN-MODULES.txt ("name version licence") has
    a folder licenses/biber/cpan/<name>-<version>/ with at least one licence or notice file in it
    (scripts/build-biber.sh writes them)."""
    if CPAN_MODULES not in found:
        return []  # reported as missing above
    with tarfile_or_zip_member(archive, prefix + CPAN_MODULES) as handle:
        lines = handle.read().decode().splitlines()
    problems = []
    listed = 0
    for line in lines:
        if not line.strip() or line.startswith("#"):
            continue
        parts = line.split()
        if len(parts) < 3:
            problems.append(f"{CPAN_MODULES}: cannot read the line {line!r}")
            continue
        listed += 1
        folder = f"{CPAN_LICENSES}{parts[0]}-{parts[1]}/"
        if not any(name.startswith(folder) for name in found):
            problems.append(f"no licence text of the CPAN distribution {parts[0]} {parts[1]} in {folder}")
    if not listed:
        problems.append(f"{CPAN_MODULES} lists no distribution")
    return problems


def tarfile_or_zip_member(archive, name):
    import io

    archive = Path(archive)
    if archive.suffix == ".zip":
        with zipfile.ZipFile(archive) as zf:
            return io.BytesIO(zf.read(name))
    with open_tar(archive) as tf:
        for member in tf:
            if member.isfile() and (member.name[2:] if member.name.startswith("./") else member.name) == name:
                return io.BytesIO(tf.extractfile(member).read())
    raise KeyError(name)


def deb_version(tag):
    """The .deb version of a tag, as package-deb.sh writes it: only the first hyphen becomes ~,
    so a pre-release sorts before its release (v1.2.3-rc-1 -> 1.2.3~rc-1)."""
    return tag.removeprefix("v").replace("-", "~", 1)


def check_release(dist, tag):
    """Problems of a release's tool archives: each target has a valid archive or a documented gap."""
    problems = []
    for os_name, arch in TARGETS:
        ext = "zip" if os_name == "windows" else "tar.gz"
        archive = Path(dist) / f"refract-tools-{tag}-{os_name}-{arch}.{ext}"
        if not archive.is_file():
            problems.append(f"missing {archive.name}")
            continue
        problems += [f"{archive.name}: {p}" for p in check(archive, os_name, arch)]
    for arch in ("amd64", "arm64"):
        for name in (f"refract-{tag}-linux-{arch}.tar.gz", f"refract_{deb_version(tag)}_{arch}.deb"):
            package = Path(dist) / name
            if not package.is_file():
                problems.append(f"missing {name}")
            else:
                problems += [f"{name}: {p}" for p in check_package(package, tag, arch)]
    for arch in ("amd64", "arm64"):
        package = Path(dist) / f"refract-{tag}-windows-{arch}.zip"
        if not package.is_file():
            problems.append(f"missing {package.name}")
            continue
        problems += [f"{package.name}: {p}" for p in check_package(package, tag, arch)]
    return problems


def gaps_text(tag):
    lines = [f"Tools archives of {tag}: targets without one (no desktop installer may claim them):"]
    lines += [f"- {os_name}-{arch}: {why}" for (os_name, arch), why in sorted(GAPS.items())]
    return "\n".join(lines) + "\n"


def main(argv):
    if len(argv) == 4 and argv[1] == "release":
        problems = check_release(argv[2], argv[3])
        for problem in problems:
            print(f"error: {problem}", file=sys.stderr)
        return 1 if problems else 0
    if len(argv) == 3 and argv[1] == "gaps":
        print(gaps_text(argv[2]), end="")
        return 0
    if len(argv) == 6 and argv[1] == "manifest":
        manifest(argv[2], argv[3], argv[4], argv[5])
        return 0
    if len(argv) == 5 and argv[1] == "package":
        problems = check_package(argv[2], argv[3], argv[4])
        for problem in problems:
            print(f"error: {problem}", file=sys.stderr)
        return 1 if problems else 0
    if len(argv) == 5 and argv[1] == "check":
        problems = check(argv[2], argv[3], argv[4])
        for problem in problems:
            print(f"error: {problem}", file=sys.stderr)
        return 1 if problems else 0
    print(__doc__, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main(sys.argv))
