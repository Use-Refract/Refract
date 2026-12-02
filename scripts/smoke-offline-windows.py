#!/usr/bin/env python3
"""Smoke test of `refract local` on Windows with no network and an empty profile: the first PDF
must compile from the TeX seed that ships next to the tools. The Windows counterpart of
scripts/smoke-offline.sh, which documents what is checked; this is its outer driver.

Usage: python3 -I scripts/smoke-offline-windows.py <refract.exe> <extracted-tools-dir>

Lays out an install the way the release zip does (refract.exe with the tools in its own folder,
read-only), with a fresh profile and data folder, and blocks outbound traffic with Windows
Firewall rules scoped to the programs: refract.exe, tectonic.exe, synctex.exe, rg.exe and Git's
executables. Loopback is not filtered, so the test talks to the server. Needs an administrator
(hosted Windows runners are); the rules are removed at the end. Then, as in the .sh: every
template compiles offline with a SyncTeX round trip, a package outside the seed reports "needs
a download", the startup log shows source=bundled for the four tools, and an update (a new
install with another seed id) leaves the projects, refract.db and secret.key byte-identical.
"""
import ctypes
import hashlib
import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
DRIVER = HERE / "smoke-offline.py"
RULE = f"refract-smoke-offline-{os.getpid()}"


def fail(msg):
    print(f"smoke-offline: {msg}", file=sys.stderr)
    raise SystemExit(1)


def driver(base, phase, *extra):
    return subprocess.run([sys.executable, "-I", "-u", str(DRIVER), base, phase, *extra]).returncode


def netsh(*args):
    return subprocess.run(["netsh", "advfirewall", "firewall", *args], capture_output=True, text=True)


def programs(install):
    """Every executable that could reach the network: Refract, the three tools and Git's
    launcher, its executables and its HTTP helpers (git remote-https runs in git-remote-https.exe)."""
    found = [install / n for n in ("refract.exe", "tectonic.exe", "synctex.exe", "rg.exe")]
    for path in sorted((install / "git").rglob("*.exe")):
        if path.name == "git.exe" or path.name.startswith(("git-remote-", "git-http-", "git-credential-")):
            found.append(path)
    return [p for p in found if p.is_file()]


def block(install):
    for program in programs(install):
        out = netsh("add", "rule", f"name={RULE}", "dir=out", "action=block", f"program={program}", "enable=yes")
        if out.returncode != 0:
            fail(f"can't add a firewall rule for {program} (this needs an administrator): {out.stdout}{out.stderr}")


def seal(path, on):
    # Read-only attribute on every file: the install of an administrator-owned folder.
    subprocess.run(["attrib", "+R" if on else "-R", f"{path}\\*", "/S", "/D"], capture_output=True)


def install_to(root, exe, tools):
    root.mkdir(parents=True)
    shutil.copytree(tools, root, dirs_exist_ok=True)
    shutil.copy(exe, root / "refract.exe")
    return root


def digest(data):
    out = []
    for top in ("projects", "refract.db", "secret.key"):
        full = data / top
        files = [p for p in full.rglob("*") if p.is_file()] if full.is_dir() else ([full] if full.exists() else [])
        for p in files:
            out.append((p.relative_to(data).as_posix(), p.stat().st_mtime_ns, hashlib.sha256(p.read_bytes()).hexdigest()))
    return sorted(out)


def main():
    if len(sys.argv) != 3:
        print(__doc__, file=sys.stderr)
        return 2
    exe = Path(sys.argv[1]).resolve()
    tools = Path(sys.argv[2]).resolve()
    if os.name != "nt" or not ctypes.windll.shell32.IsUserAnAdmin():
        fail("needs Windows and an administrator (it adds firewall rules)")
    if not exe.is_file() or not (tools / "tex-seed" / "cache").is_dir():
        fail(f"need {exe} and a tex-seed in {tools}")
    seed = json.loads((tools / "tex-seed" / "seed.json").read_text())
    work = Path(tempfile.mkdtemp(prefix="refract-smoke-")).resolve()  # long path: netsh rejects 8.3 names (RUNNER~1)
    server = None
    try:
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            port = s.getsockname()[1]
        base = f"http://127.0.0.1:{port}"
        home, data = work / "home", work / "data"
        for sub in ("AppData/Local", "AppData/Roaming", "tmp"):
            (home / sub).mkdir(parents=True)
        # Nothing of the runner's environment: no REFRACT_*, no TECTONIC_CACHE_DIR, no Git on the PATH.
        system = os.environ.get("SYSTEMROOT", r"C:\Windows")
        env = {
            "SYSTEMROOT": system, "PATH": system + r"\System32", "USERPROFILE": str(home),
            "HOME": str(home), "LOCALAPPDATA": str(home / "AppData/Local"), "APPDATA": str(home / "AppData/Roaming"),
            "TEMP": str(home / "tmp"), "TMP": str(home / "tmp"), "REFRACT_DATA_DIR": str(data),
        }

        install1 = install_to(work / "install1", exe, tools)
        install2 = install_to(work / "install2", exe, tools)
        block(install1)
        block(install2)

        # The network really is blocked. The rules are on the programs, so Tectonic is the probe:
        # with an empty cache it has to fetch the bundle's index, which must fail on the network.
        probe = work / "probe"
        (probe / "cache").mkdir(parents=True)
        (probe / ".out").mkdir()
        (probe / "main.tex").write_text("\\documentclass{article}\n\\begin{document}probe\\end{document}\n")
        out = subprocess.run(
            [str(install1 / "tectonic.exe"), "main.tex", "--outdir", ".out", "--synctex", "--keep-logs", "--untrusted",
             "-Z", "continue-on-errors", "--bundle", seed["bundle"]["url"]],
            cwd=probe, env={**env, "TECTONIC_CACHE_DIR": str(probe / "cache")}, capture_output=True, text=True, timeout=300)
        text = out.stdout + out.stderr
        if out.returncode == 0 or (probe / ".out" / "main.pdf").exists():
            fail("the firewall rules don't block tectonic.exe: it compiled with an empty cache\n" + text)
        if "couldn't get it from the internet" not in text:
            fail("the network probe failed, but not on the network:\n" + text)
        # And Git's HTTPS helper is blocked too (the bundled git, as Refract runs it).
        git = subprocess.run([str(install1 / "git" / "cmd" / "git.exe"), "ls-remote", "https://github.com/Use-Refract/Refract.git"],
                             env={**env, "GIT_CONFIG_NOSYSTEM": "1", "GIT_TERMINAL_PROMPT": "0"}, capture_output=True, text=True, timeout=120)
        if git.returncode == 0:
            fail("the firewall rules don't block git: ls-remote reached github.com")
        print("smoke-offline: network blocked (firewall rules on the programs), probed with tectonic.exe and git.exe")

        def start(install, log):
            nonlocal server
            server = subprocess.Popen([str(install / "refract.exe"), "local", "--no-browser", "--port", str(port)],
                                      env=env, stdout=open(log, "w"), stderr=subprocess.STDOUT)
            if driver(base, "ready") != 0:
                print(Path(log).read_text(errors="replace"), file=sys.stderr)
                fail("refract local did not start")

        def stop():
            nonlocal server
            server.terminate()
            server.wait(30)
            server = None

        def show(log):
            print(f"--- {log}", file=sys.stderr)
            print(Path(log).read_text(errors="replace")[-6000:], file=sys.stderr)

        # 1. First run on an empty profile, from a read-only install.
        seal(install1, True)
        log1 = work / "server1.log"
        start(install1, log1)
        text = log1.read_text(errors="replace")
        if "TeX seed ready" not in text:
            show(log1)
            fail("the TeX seed was not applied at startup")
        if driver("-", "tools-log", str(log1)) != 0:
            show(log1)
            fail("the startup log does not show the bundled tools")
        if driver(base, "compile") != 0:
            show(log1)
            fail("compile checks failed")
        if seed["id"] not in (data / "tectonic-cache" / "refract-seed.json").read_text():
            fail("the cache marker does not name the seed")
        if (home / "AppData/Local/Tectonic").exists():
            fail("Tectonic made a cache in the profile")
        stop()

        # 2. An update: another seed (a changed id and one more file); data and downloads survive.
        bundle = seed["bundle"]["digest"]
        downloaded = data / "tectonic-cache" / "bundles" / "data" / bundle / "smoke-user-download.sty"
        downloaded.parent.mkdir(parents=True, exist_ok=True)
        downloaded.write_text("downloaded by the person\n")
        before = digest(data)
        if not before:
            fail("no data to compare")
        seal(install2, False)
        seed2 = install2 / "tex-seed"
        added = b"% added by the update\n"
        rel = f"cache/bundles/data/{bundle}/smoke-new-in-update.sty"
        (seed2 / rel).write_bytes(added)  # rel is relative to the seed folder, "cache/" is the cache itself
        manifest = json.loads((seed2 / "seed.json").read_text())
        manifest["files"][rel] = hashlib.sha256(added).hexdigest()
        listing = "".join(f"{v}  {k}\n" for k, v in sorted(manifest["files"].items()))
        manifest["id"] = hashlib.sha256((listing + "update").encode()).hexdigest()
        (seed2 / "seed.json").write_text(json.dumps(manifest, indent=2, sort_keys=True))
        if manifest["id"] == seed["id"]:
            fail("the update seed has the same id")
        seal(install2, True)
        log2 = work / "server2.log"
        start(install2, log2)
        stop()
        if digest(data) != before:
            fail("the update changed the projects, the database or the key")
        if manifest["id"] not in (data / "tectonic-cache" / "refract-seed.json").read_text():
            fail("the marker still names the old seed")
        if not (data / "tectonic-cache" / rel.removeprefix("cache/")).exists():
            fail("the update's new file was not copied")
        if "downloaded by the person" not in downloaded.read_text():
            fail("a downloaded package was lost")
        text = log2.read_text(errors="replace")
        if '"copied":1,' not in text and "copied=1 " not in text:
            show(log2)
            fail("the update should copy exactly the new file")

        # 3. The same projects still compile after the update.
        log3 = work / "server3.log"
        start(install2, log3)
        if driver(base, "compile") != 0:
            show(log3)
            fail("compile checks failed after the update")
        stop()
        print("smoke-offline: ok (windows)")
        return 0
    finally:
        if server is not None:
            server.kill()
        netsh("delete", "rule", f"name={RULE}")
        subprocess.run(["attrib", "-R", f"{work}\\*", "/S", "/D"], capture_output=True)
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main())
