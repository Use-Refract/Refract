#!/usr/bin/env python3
"""Adds the bundled tools to a Linux release tarball (release.yml, job linux-package).

Usage: package-linux.py <cli-tar.gz> <tools-tar.gz> <tag> <arch>

<cli-tar.gz> is refract-<tag>-linux-<arch>.tar.gz as the build job made it (refract, README.md, LICENSE
in the folder refract-<tag>-linux-<arch>/). It is rewritten in place with the layout internal/tools
expects: bin/refract and libexec/refract/ (the tools archive's files: tectonic, synctex, rg, biber/,
tex-seed/, licenses/, the manifest). There is no Git in it (the Linux tools archive has none: install git).
Everything is owned by root and not writable by group or others, so Refract trusts the folder.
Verify the result with `tools-archive.py package`.
"""

import shutil
import sys
import tarfile
import tempfile
from pathlib import Path


def owned(info, mode=None):
    info.uid = info.gid = 0
    info.uname = info.gname = "root"
    info.mode = (mode if mode is not None else info.mode) & ~0o022
    return info


def package(cli, tools, tag, arch):
    cli, tools = Path(cli), Path(tools)
    name = f"refract-{tag}-linux-{arch}"
    with tarfile.open(cli) as src, tarfile.open(tools) as tool_tar:
        wanted = {f"{name}/refract", f"{name}/README.md", f"{name}/LICENSE"}
        have = {m.name for m in src}
        missing = sorted(wanted - have)
        if missing:
            raise ValueError(f"{cli.name} has no {missing[0]}")
        with tempfile.NamedTemporaryFile(dir=cli.parent, suffix=".tar.gz", delete=False) as out:
            pass
        try:
            with tarfile.open(out.name, "w:gz") as merged:
                for rel in ("", "bin", "libexec", "libexec/refract"):
                    d = tarfile.TarInfo(f"{name}/{rel}".rstrip("/"))
                    d.type = tarfile.DIRTYPE
                    merged.addfile(owned(d, 0o755))
                for member in src:
                    if member.isdir():
                        continue
                    data = src.extractfile(member) if member.isfile() else None
                    if member.name == f"{name}/refract":
                        member.name = f"{name}/bin/refract"
                        member = owned(member, 0o755)
                    else:
                        member = owned(member)
                    merged.addfile(member, data)
                for member in tool_tar:
                    rel = member.name[2:] if member.name.startswith("./") else member.name
                    if rel in ("", "."):
                        continue
                    if rel.startswith("/") or ".." in Path(rel).parts:
                        raise ValueError(f"unsafe path {member.name} in the tools archive")
                    if not (member.isfile() or member.isdir()):
                        raise ValueError(f"{member.name} in the tools archive is neither a file nor a folder")
                    data = tool_tar.extractfile(member) if member.isfile() else None
                    member.name = f"{name}/libexec/refract/{rel}"
                    member = owned(member, 0o755 if member.isdir() or member.mode & 0o111 else 0o644)
                    merged.addfile(member, data)
        except BaseException:
            Path(out.name).unlink(missing_ok=True)
            raise
    Path(out.name).chmod(0o644)
    shutil.move(out.name, cli)


if __name__ == "__main__":
    if len(sys.argv) != 5:
        print(__doc__, file=sys.stderr)
        sys.exit(2)
    package(*sys.argv[1:])
