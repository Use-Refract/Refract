# Refract desktop for Windows and Linux: Tauri 2 spike (X3, throwaway)

Issue [#155](https://github.com/Use-Refract/Refract/issues/155). This directory is a **spike**: the code runs `refract local --embedded` as a child process and shows the web app in WebView2 (Windows) or WebKitGTK (Linux), as `macos/` does with WKWebView. It is not production code and will not be merged. The answers below are what the spike is for; X4 to X7 should take them from here.

The spike branch is based on #164 (L11, Linux packages), which sits on #163 (L12, Windows package): it uses their runtime layout and tools archives.

## What is here

```
desktop/
  README.md             this file (results at the end)
  SPIKE-MANUAL.md       the checklist for what the self-test cannot see (21 numbered items)
  ui/index.html         the bundled loading page (the window starts here, the cookie is set, then it navigates)
  src-tauri/
    Cargo.toml          exact pins of every Tauri crate
    tauri.conf.json     resources (runtime as a directory, not externalBin), NSIS currentUser, deb depends, updater pubkey
    build.rs            AppManifest: declares the app commands so they get allow-* permissions
    capabilities/local.json    core:default for the bundled page only
    nsis/installer.nsi  Tauri's NSIS template with one line changed (install dir)
    selftest/           init.js (in-page tests), probe pages for the canary
    src/supervisor.rs   spawn refract --embedded, token, ready line, stdin close, kill tree, Job Object
    src/lock.rs         origin lock: WebView2 WebResourceRequested filter, WebKitGTK content rule list
    src/selftest.rs     canary and probe-page listeners, a tiny HTTP client, the results file
    src/main.rs         window, cookie, remote capability, downloads, links, quit, updater, self-test run
.github/workflows/desktop-spike.yml   Windows build of the three installers (throwaway)
```

The runtime is staged by hand into `desktop/runtime/` (git-ignored) in the layout `internal/tools` expects, and bundled as **resources**:

- Windows: `runtime\refract.exe` with the #163 tools zip unpacked beside it (`tectonic.exe`, `synctex.exe`, `rg.exe`, `git\` MinGit, `tex-seed\`, `licenses\`). Installed to `<install dir>\runtime\`.
- Linux: `runtime/bin/refract` and `runtime/libexec/refract/` (the #164 tools archive). Installed to `/usr/lib/Refract/runtime/`.

## Running the spike

Pinned versions are in the results section. Build needs Rust (the Mac's 1.89 is too old for the current Tauri crates; the Ubuntu VM used 1.100.1) and `cargo install tauri-cli --locked --version 2.13.0`.

```sh
make web && CGO_ENABLED=0 go build -o desktop/runtime/bin/refract ./cmd/refract    # Linux layout (GOOS=linux GOARCH=arm64 from a Mac)
# unpack the tools archive of a tools.yml run into desktop/runtime/libexec/refract/
cd desktop/src-tauri && cargo tauri build --bundles deb          # Linux; on Windows: --bundles nsis
```

Environment variables (all optional, all spike-only):

| Variable | Effect |
|---|---|
| `REFRACT_SPIKE_SELFTEST=1` | run the automatable checks and write `selftest.json` to `REFRACT_SPIKE_OUT_DIR`, then quit through the normal quit path |
| `REFRACT_SPIKE_LOCK=off` | control run: no origin lock, to prove the canary really detects leaks |
| `REFRACT_SPIKE_HOST=name.localhost` | load the server under this host name and scope the cookie to it |
| `REFRACT_SPIKE_RUNTIME`, `REFRACT_DATA_DIR`, `REFRACT_SPIKE_WEBVIEW_DIR` | runtime folder, server data folder, web view profile folder |
| `REFRACT_SPIKE_MODE=update` + `REFRACT_SPIKE_UPDATE_URL` | updater flow: stop the server, check, download, verify, install |
| `REFRACT_SPIKE_SKIP=probe,app,ws` | skip self-test phases while iterating |

How the self-test works: the app starts the server, creates a project over HTTP with the token, starts a **canary** (an HTTP listener on another 127.0.0.1 port that logs every request, whether it has a cookie header and whether that carries `refract_embed`) and a **probe page server** (a third port, allowed by the lock only in the self-test, so that pages with scripts and no CSP can run the attack vectors). The main window runs `selftest/init.js` in every frame (cookie, IPC probes, sandboxed frames, window.open); a second window loads the declarative HTML/SVG probes; a third the scripted probes. Results from pages come back through `document.title` (`on_document_title_changed`), since no IPC command is exposed to the page. The control run (`REFRACT_SPIKE_LOCK=off`) shows what the canary sees without the lock.

## Findings that change X4 to X7

1. **WebView2 cannot lock WebSockets with `WebResourceRequested`.** Everything else is blocked, but `new WebSocket("ws://127.0.0.1:<other>")` reaches the other port and carries the token cookie. WebKitGTK's content rule list blocks it. Mitigation proven on both engines: load the server under a `*.localhost` host name (`refract`'s host policy already accepts `*.localhost`) and scope the cookie to that host. Cookies are per host, not per port, so a request to `127.0.0.1:<other>` never carries it, lock or no lock (43 and 40 canary requests with the lock off, none with the cookie). The same rule cuts the other way: a WebSocket to the same host name on another port (`ws://<name>.localhost:<other>`) would be expected to carry the cookie, and the page can read its own host name. The canary listened only on `127.0.0.1`, so that case is **unverified** (see "Go / no-go"). Keep the lock as well.
2. **The project-file route in the plan's question 2 is not reachable as described.** Every `/api/*` request, GET included, needs the `X-Refract` header, so a navigation to a project file (or an iframe/img on one) gets 403; and the file is served under `Content-Security-Policy: sandbox`, which disables scripts. The web app shows files through `fetch` plus `blob:` (`api.ts`, `BinaryView`). The spike therefore tested the vectors from script-capable probe pages on a third loopback origin instead, which is the harder case.
3. **`killpg` is not enough on Linux.** Refract runs tectonic and git in their own process groups (`internal/proctree`), so killing the server's group left tectonic running (`leftoverAfterKill: ["tectonic:41363"]`). Walking the descendants first and killing them all fixed it. The graceful path (stdin close) is clean. Windows: the Job Object leaves nothing.
4. **Quit.** If the close handler calls `prevent_close()` it must let the close through once the app is exiting, or `app.exit()` hangs on Windows. With no window, `app.exit()` did not end the process on Windows either: the update and version modes use `std::process::exit`.
5. **NSIS default install dir is the data folder** (see question 8). The uninstaller keeps `HKCU\Software\<manufacturer>\Refract` unless "delete app data" is ticked, and the installer prefers it over its own default: existing installs keep their old directory even after the template is fixed.
6. **The `.deb` is named `refract`** (Tauri derives it from `productName`), the same as the CLI package of #164. It also installs to `/usr/lib/Refract/` and downloads `libgsttauriasset.so` from GitHub while bundling.
7. **IPC:** `app.add_capability()` at runtime gives an exact-origin capability (the port is only known after the ready line); `tauri-build`'s `AppManifest::commands` makes the `allow-*` permission. The top frame got one command; the other nine probes (`plugin:*` and a registered but ungranted command) were "not allowed by ACL" and the ungranted command never ran. Sub-frames: WebKitGTK injects no `__TAURI_INTERNALS__` into iframes; WebView2 does, and the call fails ("Origin header is not a valid URL").
8. **Tectonic, ripgrep and synctex are `source=bundled` in both installed layouts**, git on Windows (bundled MinGit) and from `PATH` on Linux (the Linux archive has none; the `.deb` depends on `git`).
9. **A web-view detail for X4:** `window.refractFlush()` and `host_flush_result` round trip in 0 to 5 ms with nothing pending, so the 6 s budget is the web app's own flush time.
10. **The Linux session lock** (GNOME locks the VM after 5 minutes) hides the window: the spike ran headless in that sense (WebKit's own snapshots only). Acceptance runs need an unlocked session.
11. **A running app blocks the Windows installer** (passive mode waits for it to close), so X1's updater must make sure every instance is gone, not only the one that called `install()`.

## Spike results (X3)

Engines and versions: **WebView2 158.0.4370.45** (Windows 11 Home ARM64 VM, the app is x64 under emulation), **WebKitGTK 2.52.6** (Ubuntu 24.04 arm64 VM, Apple virtualization, software rendering). Ubuntu 22.04 was not available (see question 10). Pins:

| Component | Version |
|---|---|
| `tauri` | =2.13.0 (with `wry` 0.58.2, `tauri-runtime-wry` 2.13.0) |
| `tauri-build` | =2.8.0 |
| `tauri-cli` | 2.13.0 (`cargo install --locked`) |
| `tauri-plugin-updater` | =2.14.1 |
| `tauri-plugin-dialog` | =2.9.0 |
| `tauri-plugin-opener` | =2.7.3 |
| `webkit2gtk` / `webkit2gtk-sys` | =3.0.0 (Linux, direct use of the content filter store through the sys crate) |
| `webview2-com` / `windows` | =0.39.1 / =0.62.2 (Windows) |
| `cairo-rs` | 0.22 (Linux, self-snapshot only) |
| Rust | 1.100.1 (Ubuntu VM); stable on `windows-latest` |

Raw results are in `spike-results/` (one self-test JSON per run, installer logs).

Summary: **questions 1, 3 pass on both engines. Question 2 passes natively on WebKitGTK and fails for one vector (WebSocket) on WebView2; the host-scoping mitigation passes on both against a different host name. Go for Linux; go for Windows on condition that the same-host-name case is verified** (see "Go / no-go" at the end).

| # | Question | WebView2 | WebKitGTK | API used |
|---|---|---|---|---|
| 1 | Token cookie | pass | pass | `WebviewWindow::set_cookie`, `delete_cookie`, `cookies_for_url` |
| 2 | Origin lock | partial: WebSocket leaks; pass with host scoping | pass | `WebResourceRequested` filter (all contexts and source kinds); `WebKitUserContentFilterStore` rule list (sys crate); `on_navigation`, `on_new_window` |
| 3 | Remote IPC | pass | pass | `add_capability` (runtime), `AppManifest::commands` |
| 4 | Process control | pass | pass (with a fix) | `CREATE_NO_WINDOW`, Job Object; `pre_exec` + `dup2` fd 3, `process_group(0)` |
| 5 | Downloads | partial | partial | `on_download` (blob, `a[download]`); dialog code path not run |
| 6 | Imports | not run (manual) | not run (manual) | `disable_drag_drop_handler()` |
| 7 | Dialogs and shortcuts | not run (manual) | not run (manual) | |
| 8 | Packaging | pass with a template change | pass | NSIS `currentUser`, template; `.deb` resources |
| 9 | Updater | pass (NSIS) | pass (`.deb`) | `tauri-plugin-updater` |
| 10 | WebKitGTK 22.04 / 24.04 | n/a | pass on 24.04 (DOM-level); 22.04 not run | `webkit_web_view_get_snapshot` |

Evidence follows per question. Raw self-test JSON came from `selftest.json` of each run; excerpts below.

### 1. Token cookie

- Set after the window exists (on the bundled loading page) and before `navigate(server url)`. The jar then holds exactly: `refract_embed`, domain `127.0.0.1`, path `/`, HttpOnly, SameSite Strict, `expires: Session`, not Secure, 64 characters. Setting took 3 to 14 ms on both engines.
- First load: the page's `fetch('/api/projects')` returned 200 and the app rendered (`rootChildren: 2`); `navStatus` 200 on WebView2. `document.cookie` was `""` (`readable: false`) on both.
- Nothing on disk: the token was written to a test file and `grep -r` over the web view profile, the data folder and `~/.config` found it in 0 of 45 + 579 + 12 files (WebKitGTK). Reusing the profile of the previous launch: `cookies()` before setting was `[]` on WebKitGTK (the session cookie is not persisted) and `[]` on a fresh WebView2 profile; WebView2 with a reused profile was not run.
- **The cookie is host-wide, not port-wide**: `cookies_for_url(<canary url>)` lists it, and with the lock off the canary received it on 40 of 40 (WebKitGTK) and 42 of 43 (WebView2) requests (the font request is CORS-anonymous and carried none). This is why question 2 matters.
- Fallback (Go-side token-to-cookie exchange): not needed.

### 2. Origin lock

Canary results, same probes in each run (declarative HTML/SVG: link, stylesheet, `@import`, `@font-face`, `background`, img, script, iframe, object, embed, poster, video, audio, SVG image/xlink/foreignObject, meta refresh; scripted: img, script, fetch no-cors and cors, XHR, WebSocket, EventSource, iframe, form POST, blob worker, direct worker, CSS url/import/font/content, prefetch, preload, link stylesheet, sendBeacon, keepalive fetch, `window.open`, `<a target=_blank>`, top-level navigation):

| Run | Canary requests | With `refract_embed` |
|---|---|---|
| WebKitGTK, lock on | 0 | 0 |
| WebKitGTK, lock off (control) | 40 | 40 |
| WebKitGTK, lock off, host `r1.localhost` | 40 | 0 |
| WebView2, lock on | **1** (`GET /js/ws`, `Upgrade: websocket`) | **1** |
| WebView2, lock off (control) | 43 | 42 |
| WebView2, lock on, host `r2.localhost` | 1 (the WebSocket) | 0 |
| WebView2, lock off, host `r3.localhost` | 43 | 0 |

- WebKitGTK: `Block` everything, then `ignore-previous-rules` for the exact origin(s) (`http`, `https`, `ws`, `wss`, `blob:`) and `data:`, `about:`, `tauri:`, `ipc:`, `asset:`. WebKit's regex subset has no alternation, so one rule per scheme. Iframe, form and top-level navigations also pass through `on_navigation` (it is called for sub-frames on WebKitGTK; it listed `/decl/iframe`, `/js/iframe`, `/js/form`, `/js/navigation`). `window.open` and `target=_blank` go to `on_new_window` (denied; `window.open` returns `null`).
- WebView2: `AddWebResourceRequestedFilterWithRequestSourceKinds("*", ALL, ALL)` and a 403 response for anything outside the origin catches every other vector, workers included (`worker_fetch`, `importScripts`), plus `on_navigation`/`on_new_window`. WebSockets do not go through `WebResourceRequested`; that is the leak. wry's own custom-protocol hosts (`tauri.localhost`, `ipc.localhost`) must stay allowed.
- Mitigation: see finding 1. With a `*.localhost` host the page still works on both engines (API 200, workspace renders) and no canary request carries the token even with the lock off.

### 3. Remote IPC

- A runtime capability `{"windows":["main"],"remote":{"urls":["http://127.0.0.1:<port>/*"]},"permissions":["allow-host-flush-result"]}`; the bundled-page capability (`core:default`) is `local: true` and does not apply to the server origin.
- Top frame at the server origin: `host_flush_result` OK; `plugin:app|version`, `plugin:dialog|open`, `plugin:opener|open_url`, `plugin:updater|check`, `plugin:event|listen`, `plugin:window|close`, `plugin:webview|webview_close`, `plugin:path|resolve_directory` and the registered-but-ungranted `selftest_secret` all failed with `Command ... not allowed by ACL` on both engines. `secret_command_hits: 0`.
- Sandboxed frames (`sandbox="allow-scripts"` iframe with `srcdoc`, and a project file): WebKitGTK has no `__TAURI_INTERNALS__` in either (`internals: false`); WebView2 had it in the file frame but every call failed with "Origin header is not a valid URL" (the srcdoc frame produced no report on WebView2).
- Flush round trip (`eval` of `window.refractFlush()` then `invoke('host_flush_result')`): WebKitGTK 0 to 3 ms, WebView2 1 to 5 ms (five runs each, nothing pending). Not a test of a slow flush; the web app's `flush.ts` decides that.

### 4. Process control

- Linux, `--token-fd 3`: `pre_exec` with `dup2(read_end, 3)`; the token is written and the write end closed before spawn. The server printed the ready line on the first try. Process group: `process_group(0)`; plain `killpg` left tectonic (finding 3); descendants first, then SIGKILL: `leftoverAfterKill: []`, 2 to 4 ms. Closing stdin: server gone in 0.05 s (idle).
- Windows: `REFRACT_EMBED_TOKEN` accepted; `CREATE_NO_WINDOW`; stdin close: 0.05 s; Job Object (no `KILL_ON_JOB_CLOSE`) with a hung compile (`\def\a{\a}\a`): `processesDuringHungCompile: [refract x2, tectonic]`, `TerminateJobObject` in 12 ms, `leftoverAfterKill: []`. Console windows: top-level windows of the app's process tree were enumerated every 250 ms through the whole run, including the hung compile: only `Tauri Window` and `Tao Thread Event Target` classes, never `ConsoleWindowClass`, `CASCADIA` or any window of refract, tectonic or git (the SSH session cannot show a window, so manual item 17 is the visual confirmation). Git was not caught running during the kill, the job covers it.

### 5. Downloads

- `on_download` fires for a blob URL with `a[download]` (what `api.ts` does) on both engines, with the suggested path in the Downloads folder and a settable destination; `Finished` reports success. The engines already clean the name: WebKitGTK gave `2_fdp.zip` for `Thesis: Draft/2<RLO>fdp.zip`, WebView2 `Thesis_ Draft_2_fdp.zip`; the spike's `sanitize` (the Swift `DownloadName` rules) left both unchanged.
- The save dialog (`tauri-plugin-dialog` `blocking_save_file` inside the handler) is written but was not exercised (no screen): manual items 1 to 3. Whether a blocking dialog on the handler's thread is safe is the open question.
- Attachment by navigation (`/export`) and `a[download]` of an `/api` file URL get 403 because of the `X-Refract` header, so the web app can't use them; they are not a requirement.

### 6 and 7. Imports, dialogs, shortcuts

`disable_drag_drop_handler()` is set on every window. File inputs, `webkitdirectory`, folder drops, `confirm`/`beforeunload`, the clipboard and Ctrl+Enter/S/F/P need a person: `SPIKE-MANUAL.md` items 4 to 11. `window.open` and `target=_blank` are handled (denied, then opened with `tauri-plugin-opener` in a normal launch).

### 8. Packaging

- **NSIS default per-user install dir is `%LocalAppData%\Refract`, the data folder** (confirmed in the bundler's `installer.nsi` line 351 and by installing): 933 files (928 runtime, `uninstall.exe`, the app, and the stand-in `refract.db`, `secret.key` and `projects\`) in one folder. The uninstaller removed only its own files (data folder byte-identical).
- With the template line changed to `$LOCALAPPDATA\Programs\${PRODUCTNAME}`: installed to `%LocalAppData%\Programs\Refract` (930 files: 928 runtime + app + uninstaller), the data folder untouched after install and after uninstall (SHA-256 manifest identical), Start menu entry made, registry key removed. Silent install took 12 to 46 s. `Setup.exe /S /D=%LocalAppData%\Programs\Refract` with the unmodified installer also installs there (tested), but does not change the default the user sees in the interactive installer or the updater's choice.
- Resource files: **928** for the #163 Windows x64 tools zip (1,016 entries with folders) plus `refract.exe`; the plan's "about 2,000" is high. Linux: 554 files in the `.deb`.
- Linux `.deb`: executable bits survive (`refract`, `rg`, `tectonic`, `synctex` and the app are `-rwxr-xr-x`, directories `root:root`), installed under `/usr/lib/Refract/runtime`. The log of the installed app: `tectonic`, `synctex`, `rg` `source=bundled`, `git` `source=path`. Windows: all four `source=bundled`, git as `runtime\git\cmd\git.exe`.
- Uninstall leaves the data folder byte-identical: shown for the NSIS uninstaller above; for the `.deb` the data folders live in the home folder and `dpkg -r` does not touch it.

### 9. Updater

- Throwaway key made with `tauri signer generate` on the Ubuntu VM (private key never in the repo, public key in `tauri.conf.json`), artifacts signed with `tauri signer sign`, served from a local HTTP endpoint (`dangerousInsecureTransportProtocol` for the spike only). The flow: `check()`, stop the server, `download_and_install()`.
- Linux `.deb` (updater target `linux-aarch64-deb`, installed with `dpkg -i`): a tampered copy (one byte changed) was rejected with `The signature verification failed` and the app kept running; the good artifact installed after the server had stopped gracefully in 0.05 s, `dpkg-query` went from 0.0.1 to 0.0.2. The updater tries `pkexec`, then `zenity`/`kdialog` for a password, then `sudo dpkg -i`; the VM run used the `sudo` fallback (the others were shimmed to fail), so the polkit prompt path is unverified.
- Windows NSIS (updater target `windows-x86_64-nsis`; Tauri runs `Refract-0.0.2-installer.exe /P /UPDATE /R /ARGS`, passive mode): the tampered copy (one byte flipped) was rejected with `The signature verification failed`, the process finished normally and the installed version stayed 0.0.1. The good artifact: the server stopped first (`serverStop.graceful`, 0.05 s, no `refract` process left), then `download_and_install` handed over to the installer and the app exited by itself (3 s); `DisplayVersion` became 0.0.2 in `%LocalAppData%\Programs\Refract` and the installed exe reported `app_version: 0.0.2` afterwards. One trap: if another instance of the app is running (a normal launch from the Start menu), the passive installer waits for it to close and never finishes; the updater's own exit is not enough then.
- Not covered: a real signed Authenticode build, SmartScreen, the Windows update relaunch (`/R`) in a visible session, and a Linux update through the polkit prompt.

### 10. WebKitGTK

- Ubuntu 24.04 (WebKitGTK 2.52.6, software rendering in the VM, `libEGL warning: egl: failed to create dri2 screen` in the journal): the window renders (a `webkit_web_view_get_snapshot` of the project list and the workspace shows the full UI); **`WEBKIT_DISABLE_DMABUF_RENDERER` was not needed here**; a real GPU (NVIDIA especially) is untested.
- CodeMirror: present and populated (the template's `main.tex`) in every run. PDF.js: with a second Compile click after 20 s the canvases were painted (`paintedSamples: 1800`, `recompiledAfter20s: true`); after the first click alone the PDF was fetched but no canvas appeared in 4 of 6 early runs (WebKitGTK) and 1 of 2 WebView2 runs, so there is a first-compile race somewhere between the harness and the viewer that the spike did not resolve. The WebKitGTK session was locked (`hasFocus` false), and unlocking it is outside what the spike may do: nothing was seen on a real screen. Pixels and interaction: manual items 12 and 13.
- Ubuntu 22.04: not available in the VMs; manual item 21.

### Go / no-go

- **Question 1 (cookie): go, both engines, natively.**
- **Question 2 (origin lock): go on WebKitGTK natively; conditional go on WebView2 with the host-scoping mitigation.** WebView2 passes everything except WebSockets, which reach other loopback ports; with the cookie scoped to a `*.localhost` name, WebSockets to `127.0.0.1:<other>` carried nothing. What the canary did not test is a WebSocket to the same host name on another port: cookies ignore the port, so it is expected to carry the cookie. Before relying on the mitigation, run the canary on `<name>.localhost:<other>`; if the cookie arrives, the Windows lock needs another answer (X6). Without the mitigation the Windows lock is not enough.
- **Question 3 (remote IPC): go, both engines, natively.**
- **Preferences across restarts are a separate follow-up.** The web app keeps settings in `localStorage`, which is per origin (scheme, host and port). A stable host name alone doesn't keep them: the embedded server picks its port at launch, so a different port is a different origin and the settings are gone. Either the port must also be stable per installation (with a fallback when it is taken, which loses them again) or the settings move out of `localStorage` (to the server or the host app). Not decided by this spike.
- X4 to X7 changes: host bridge uses only `refractFlush` and `host_flush_result` (X4); X5 adds the host-name scoping, the descendant kill on Linux, the exit handling, and a distinct `.deb` package name; X6 specifies the lock per engine as above; X1 fixes the NSIS install dir in the template and migrates existing registry entries; X7 names the package, adds `Depends: git`, and plans a polkit-aware update path.
