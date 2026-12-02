#!/usr/bin/env python3
"""Adds the bundled tools to a Windows release zip (release.yml, job windows-package).

Usage: package-windows.py <cli-zip> <tools-zip> <tag> <arch>

<cli-zip> is refract-<tag>-windows-<arch>.zip as the build job made it (refract.exe, README.md,
LICENSE in the folder refract-<tag>-windows-<arch>/). It is rewritten in place with the tools
archive's files (tectonic.exe, synctex.exe, rg.exe, git\\, tex-seed\\, licenses\\, the manifest)
beside refract.exe, the layout internal/tools expects on Windows, and a Refract.cmd that runs
`refract local`. The folder name and refract.exe's path stay as the WinGet manifests name them.
Windows arm64 has no tools archive (scripts/tools-archive.py GAPS): its zip stays as built.
Verify the result with `tools-archive.py package`.
"""

import shutil
import sys
import tempfile
import zipfile
from pathlib import Path

# CRLF, as cmd.exe expects. `local` opens the browser and keeps running in this window.
LAUNCHER = (
    "@echo off\r\n"
    "rem Starts Refract on this computer (refract local): your projects stay in %LocalAppData%\\Refract.\r\n"
    "rem Close this window, or press Ctrl+C, to stop it.\r\n"
    '"%~dp0refract.exe" local %*\r\n'
)


def package(cli_zip, tools_zip, tag, arch):
    cli_zip, tools_zip = Path(cli_zip), Path(tools_zip)
    prefix = f"refract-{tag}-windows-{arch}/"
    with zipfile.ZipFile(cli_zip) as cli, zipfile.ZipFile(tools_zip) as tools:
        names = set(cli.namelist())
        if prefix + "refract.exe" not in names:
            raise ValueError(f"{cli_zip.name} has no {prefix}refract.exe")
        clash = [n for n in tools.namelist() if prefix + n in names]
        if clash:
            raise ValueError(f"the tools archive and the CLI zip both have {clash[0]}")
        with tempfile.NamedTemporaryFile(dir=cli_zip.parent, suffix=".zip", delete=False) as out:
            pass
        try:
            with zipfile.ZipFile(out.name, "w", zipfile.ZIP_DEFLATED) as merged:
                for info in cli.infolist():
                    merged.writestr(info, cli.read(info))
                for info in tools.infolist():
                    if info.is_dir():
                        continue
                    merged.writestr(prefix + info.filename, tools.read(info), zipfile.ZIP_DEFLATED)
                merged.writestr(prefix + "Refract.cmd", LAUNCHER.encode("ascii"), zipfile.ZIP_DEFLATED)
        except BaseException:
            Path(out.name).unlink(missing_ok=True)
            raise
    shutil.move(out.name, cli_zip)


if __name__ == "__main__":
    if len(sys.argv) != 5:
        print(__doc__, file=sys.stderr)
        sys.exit(2)
    package(*sys.argv[1:])
