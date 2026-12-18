# Install Refract on your computer

This guide covers every way to run Refract for yourself, on your own computer. Nobody else can reach it, there is no account to create, and your projects stay in a folder on your disk. To share Refract with other people, see [Self-hosting](self-hosting.md) instead.

| Your system | Easiest option | What you get |
|---|---|---|
| macOS 13 or later | [The Mac app](#macos) | A normal app with everything inside. Updates itself. |
| Windows 10 or 11 (x64) | [The Windows zip](#windows) | A folder with Refract and its tools. Double-click to start. |
| Debian, Ubuntu and derivatives | [The `.deb` package](#debian-and-ubuntu) | A "Refract (browser)" entry in your applications menu. |
| Other Linux distributions | [The Linux archive](#other-linux-distributions) | A folder with Refract and its tools. Needs git. |
| Any system with Docker | [Docker](#docker) | Refract in a container on your computer. |

Whatever you choose, Refract opens in a browser tab (or in its own window, with the Mac app) and compiles your first PDF without an internet connection.

## macOS

1. Download the disk image for your Mac:
   - [Apple silicon (M1 and later)](https://github.com/Use-Refract/Refract/releases/latest/download/Refract-arm64.dmg)
   - [Intel](https://github.com/Use-Refract/Refract/releases/latest/download/Refract-amd64.dmg)

   Not sure which one you have? Open **Apple menu → About This Mac**: it says "Apple M…" or "Intel".
2. Open the downloaded file and drag **Refract** to **Applications**.
3. Open Refract from Applications or Launchpad.

With [Homebrew](https://brew.sh) you can install it with one command instead:

```sh
brew install --cask use-refract/tap/refract-app
```

The app needs nothing else: Git, Tectonic (the LaTeX compiler), SyncTeX and ripgrep come inside it. It is signed and notarized by Apple, and it updates itself (**Refract → Check for Updates…**).

**Where your data lives:** `~/Library/Application Support/Refract`. The key that protects your saved passwords and API keys is in the macOS Keychain. Updating or removing the app, even with `brew uninstall --zap`, leaves both alone.

## Windows

Refract for Windows is a zip file with everything inside. It runs on 64-bit Intel and AMD processors (x64).

1. Open the [latest release](https://github.com/Use-Refract/Refract/releases/latest) and download the file whose name ends in **`-windows-amd64.zip`** (for example `refract-v1.0.0-windows-amd64.zip`).
2. Right-click the zip and choose **Extract All…**. Extract it into a folder of your own, for example `C:\Users\<you>\Refract`. Keep all its files together: Refract finds its tools next to `refract.exe`.
3. Open the extracted folder and double-click **`Refract.cmd`**. If Windows warns that the file comes from the internet, choose **More info → Run anyway**.

A console window opens and Refract opens in your browser. Keep that window open while you work: closing it stops Refract.

**Where your data lives:** `%LocalAppData%\Refract` (for example `C:\Users\<you>\AppData\Local\Refract`). The key that protects your saved passwords and API keys is in Windows Credential Manager.

**To update**, download the new zip and extract it over the old folder (or into a new one). Your projects are not in that folder, so nothing is lost.

> **Windows on ARM:** the `-windows-arm64.zip` contains only the `refract` program, because the LaTeX compiler Refract uses (Tectonic) has no Windows ARM build yet. Use [Docker](#docker) instead, or install Tectonic, SyncTeX, ripgrep and Git yourself and run `refract local`.

## Debian and Ubuntu

1. Open the [latest release](https://github.com/Use-Refract/Refract/releases/latest) and download the `.deb` for your processor: `refract_1.0.0_amd64.deb` for most PCs, `refract_1.0.0_arm64.deb` for ARM machines (`dpkg --print-architecture` tells you which).
2. Install it from the folder where you downloaded it:

   ```sh
   sudo apt install ./refract_1.0.0_amd64.deb
   ```

3. Open **Refract (browser)** from your applications menu, or run `refract local` in a terminal.

The package includes Tectonic, SyncTeX, ripgrep and biber, and installs Git if you don't have it. It doesn't start anything on its own.

To keep Refract running in the background whenever you are logged in, enable its user service once:

```sh
systemctl --user enable --now refract.service
```

Then open <http://127.0.0.1:8080> (if that port was taken, `journalctl --user -u refract` shows the address it chose).

**Where your data lives:** `~/.local/share/refract` (or `$XDG_DATA_HOME/refract`). The key is in your desktop's keyring (GNOME Keyring, KWallet).

**To update**, install the newer `.deb` the same way. **To remove** Refract, run `sudo apt remove refract`: your projects stay.

## Other Linux distributions

1. Install Git with your package manager.
2. Download `refract-v1.0.0-linux-amd64.tar.gz` (or `-linux-arm64`) from the [latest release](https://github.com/Use-Refract/Refract/releases/latest) and extract it:

   ```sh
   tar xzf refract-v1.0.0-linux-amd64.tar.gz
   cd refract-v1.0.0-linux-amd64
   ./bin/refract local
   ```

Keep `bin/` and `libexec/` together: `libexec/refract/` holds Tectonic, SyncTeX, ripgrep and biber.

## Docker

Docker runs Refract the same way on macOS, Windows and Linux. You need [Docker Desktop](https://docs.docker.com/get-docker/) (or Docker Engine on Linux).

```sh
openssl rand -base64 32 > refract.key && chmod 600 refract.key   # once: keep this file
docker run -d --name refract -p 127.0.0.1:8080:8080 -v refract-data:/data \
  -e REFRACT_SECRET_KEY="$(cat refract.key)" \
  -e REFRACT_AUTH=none -e REFRACT_ALLOWED_HOSTS=localhost \
  ghcr.io/use-refract/refract:1.0
```

Open <http://localhost:8080>.

- `refract.key` encrypts the passwords and API keys you save in Refract. Use the same file every time you start the container: with a different key, Refract can't read them back and you have to add them again.
- `REFRACT_AUTH=none` means "no sign-in". That is safe only because `-p 127.0.0.1:8080:8080` makes Refract reachable from this computer alone. `REFRACT_ALLOWED_HOSTS=localhost` tells Refract you accept that.
- Your projects live in the Docker volume `refract-data`. Removing the container keeps them; `docker volume rm refract-data` deletes them.
- The first compile downloads the LaTeX packages it needs, so it takes longer than the next ones.

Stop it with `docker stop refract` and start it again with `docker start refract`. To update, see [Self-hosting → Updating](self-hosting.md#updating).

## The refract command

The Windows zip, the Linux packages and the Homebrew formula all contain the `refract` command. `refract local` is what the launchers run:

```sh
refract local                # start Refract and open it in your browser
refract local --port 9000    # use another port (fails if it is taken)
refract local --no-browser   # don't open the browser
refract version              # print the version
```

On macOS, if you prefer the command to the app: `brew install use-refract/tap/refract`, then `brew install tectonic` (the formula doesn't include the LaTeX tools). For a macOS binary downloaded by hand, run `xattr -d com.apple.quarantine refract` once if macOS refuses to open it.

`refract local` needs no configuration:

- It listens only on this computer (`127.0.0.1`), on port 8080 or the next free one, and prints the address.
- It has no sign-in, so no other computer can reach it.
- It keeps running until you press <kbd>Ctrl</kbd>+<kbd>C</kbd>.
- Starting it a second time opens the one already running instead of starting another.

The full list of commands is in the [configuration reference](configuration.md#command-line).

## Where your data is, and how to back it up

| System | Data folder |
|---|---|
| macOS | `~/Library/Application Support/Refract` |
| Linux | `~/.local/share/refract` (or `$XDG_DATA_HOME/refract`) |
| Windows | `%LocalAppData%\Refract` |

`REFRACT_DATA_DIR` chooses another folder. Inside it, `projects/` holds one folder per project, each a git repository, and `refract.db` holds your chats and settings.

Refract also keeps a **secret key** that encrypts your ChatGPT sign-in, API keys and git tokens. It lives in your system's credential store when there is one (macOS Keychain, the Secret Service on Linux, Windows Credential Manager), or in a `secret.key` file in the data folder when there isn't (for example on a Linux machine without a desktop).

- **Your projects don't depend on the key.** Restoring only the data folder gives you back every project and chat; you just add your API keys and sign-ins again in Settings.
- To restore everything, back up the key together with the data folder. See [Back up the secret key](#back-up-the-secret-key) below.
- You can also export any project as a .zip, or push it to GitHub, at any time.

## Offline first PDF

Tectonic, the LaTeX engine Refract uses, downloads the LaTeX packages a document needs the first time it needs them. So that you can start without waiting (or without a network), the Mac app, the Windows zip and the Linux packages ship a **TeX seed**: the files that the built-in templates and the most common packages need (`amsmath`, `graphicx`, `booktabs`, `xcolor`, `tikz`, `siunitx`, `listings`, `natbib`, `hyperref`, `cleveref` and more).

`refract local` copies it into `tectonic-cache/` in your data folder when it starts. A document that needs a package that isn't there downloads it once when you are online and keeps it for later. Offline, Refract tells you a download is needed and keeps your document as it is.

<details>
<summary>Technical details of the TeX seed</summary>

The seed is the 525 bundle files and index that its documents need, pinned to one Tectonic bundle (TeX Live 2022): every built-in template (article, thesis, presentation, letter, CV) in English and Spanish, a plain `article` at 10 pt and 12 pt, and a common set of packages (`amsmath`, `amsthm`, `graphicx`, `booktabs`, `xcolor`, `tikz`, `siunitx`, `listings`, `natbib`, `hyperref`, `cleveref`, `lmodern` with T1 fonts, and two `biblatex` documents). It is 26 MB installed (8.2 MB compressed).

At startup `refract local` copies it into the compile cache (`TECTONIC_CACHE_DIR`, or `tectonic-cache/` in the data folder) and compiles with the seed's bundle. The copy is verified with SHA-256, only adds or replaces the seed's own files (packages you downloaded stay) and is repeated if the cache is emptied. On macOS the `tectonic-cache/` folder is excluded from Time Machine. Tectonic builds its 23 MB format file from it on the first compile, in about a second. Updating Refract refreshes only the files that changed; the installation itself can be read-only.

The seed is used only by `refract local`; the server (`refract` without `local`) keeps Tectonic's own cache. `REFRACT_TEX_SEED` names another seed folder or turns it off with `none`. It is skipped, with a line in the log, when `REFRACT_TECTONIC_BUNDLE` names another bundle or the compile sandbox is on. [Packaging](../packaging/README.md#tex-seed) describes how it is built and tested.

Upgrading from a version before the seed: `refract local` now uses the seed's bundle and its own `tectonic-cache/`, not Tectonic's default cache (`~/Library/Caches/Tectonic`, `~/.cache/Tectonic`, …). Packages downloaded before belong to another bundle, so a document that needs one downloads it again. The old folder is left untouched (the log names it) and can be deleted.

</details>

## Back up the secret key

Every start logs where the key is and its `account`: `data-` followed by a hash of the data folder's path. Two data folders therefore have two keys, and **moving or renaming the data folder starts with a new key**, like restoring it on another computer: move the key with it.

**Read the key** (in the same form as a `secret.key` file):

- macOS:

  ```sh
  v=$(security find-generic-password -s Refract -a <account> -w)
  case $v in go-keyring-base64:*) printf %s "${v#go-keyring-base64:}" | base64 -D;; *) printf '%s\n' "$v";; esac
  ```

  (An item Refract created carries the `go-keyring-base64:` prefix; one you added by hand doesn't.)
- Linux: `secret-tool lookup service Refract username <account>`
- Windows: Credential Manager lists the item as `Refract:<account>` but can't show its value. If you want a key you can back up on Windows, create `secret.key` in the data folder yourself before the first run (`openssl rand -base64 32`): an existing file always wins.

**From the keychain to a file:** save that value as `secret.key` in the data folder (`chmod 600`). Refract uses the file from then on.

**From a file to the keychain:** with Refract stopped, store the file's contents as the `Refract` item for that account, then delete `secret.key`.

- macOS: `security add-generic-password -s Refract -a <account> -w` and paste the contents when it asks (passing the key after `-w` would show it to other processes).
- Linux: `secret-tool store --label=Refract service Refract username <account> < secret.key`

Other rules:

- A `secret.key` that already exists is always kept, even when a credential store works: nothing moves silently.
- Refract refuses to start if other users can read `secret.key`. On Windows the file has the folder's permissions; `%LocalAppData%` is private to your account, so choose an equally private folder if you set `REFRACT_DATA_DIR`.
- If `REFRACT_SECRET_KEY` or `REFRACT_SECRET_KEY_FILE` is set, Refract uses that key and stores nothing.
- Refract never prints or logs the key.

## Advanced: one instance per data folder

`refract local` holds an exclusive lock on `local.lock` in the data folder and records its `pid`, `version` and, once it listens, its address (`url`) there. A second `refract local` on the same folder prints `Refract is already running at <address>`, opens the browser there (unless `--no-browser`) and exits 0. While the first one is still starting, the second waits up to a minute. If the lock is held but nothing answers `/healthz`, it says which process to stop and exits 1; it never deletes anything.

The operating system drops the lock when the process ends, even after `kill -9`, so a leftover `local.lock` never blocks the next start. Don't delete it while Refract runs. Different data folders run side by side.

`REFRACT_ADDR` may choose another loopback address (`127.0.0.1` or `[::1]`) instead of `--port` (not both); any other address is refused. `REFRACT_AUTH` is ignored. Other `REFRACT_*` variables work as for the server ([configuration reference](configuration.md)).

Programs that wrap Refract (like the desktop app) can use `refract local --status` and `refract local --embedded`: see [Embedding Refract](embedding.md).
