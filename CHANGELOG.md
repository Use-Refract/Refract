# Changelog

Notable changes to Refract. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- **Choose figures by sight.** Type `\image` in the editor to list the project's images (PDF, PNG, JPEG) with thumbnails and a larger preview. Choosing one inserts a standard `figure` with the cursor in the caption, or only the image inside an existing figure. `\includegraphics{` shows the same thumbnails.
- **Fold sections in the editor**, from `\part` to `\paragraph`: click the arrow beside a heading, or use **Fold all sections** and **Unfold all sections** in the command palette. Going to an error, a search result or a place in the PDF opens the section it is in. Folding never changes the file.

### Fixed

- Changing page or scrolling in the PDF at the moment a recompiled document replaces it is no longer undone.

## [1.0.0] - 2026-12-18

The first stable release. Refract is ready for one person moving from Overleaf or Prism: on a server, with `refract local`, or as the signed macOS app, which now updates itself. This release adds project search, spellcheck, safe concurrent saves, account administration and export, an offline first compile and optional biber, and moves the project to the [Use-Refract](https://github.com/Use-Refract) organization.

### Added

- The project checks flag pdfTeX-only settings such as `\pdfoutput=1`, `\pdfminorversion=7` or `\pdfinclusioncopyfonts=1`, common in Overleaf, arXiv and journal templates (IEEE's among them). Refract compiles with XeLaTeX, where they stop the document before `\documentclass`; the warning says to delete them or wrap them in `\ifdefined … \fi`. Lines already wrapped like that are not flagged.
- **Concurrent saves never overwrite silently.** Files carry an `ETag` and saves send `If-Match`: when a file changed elsewhere (another tab, a pull, a history restore or an accepted assistant change), autosave stops for that file, keeps your text and shows a bar to **Compare** (side by side), **Keep mine** or **Use the other version** (asks first). Leaving the page with a conflict open asks first; files without edits reload by themselves when you come back to the tab. In the API, `PUT /api/projects/{id}/file` accepts `If-Match` and `If-None-Match: *` (409 `file_changed` with the current `ETag`); without them it behaves as before.
- **Search in project** (<kbd>⇧⌘F</kbd>, or the Search tab in the sidebar): finds text across the project's text files as you type, with match case, whole word and regular expression options. Results are grouped by file and open the file with the match selected. It searches unsaved edits too, runs in the browser, skips files over 2 MB and lists the first 2,000 matches.
- Spellcheck in the editor, using the browser's own spellchecker, without noise on LaTeX syntax (commands, citation and reference keys, paths, math, comments, verbatim and code environments). The language follows `babel` or `polyglossia` in the main file and can be set per project from the project menu; **Settings → Editor → Spellcheck** turns it off.
- Administrators can create, rename, unlock and delete accounts, reset passwords, and end sessions from **Account administration**. The page also shows each account's model usage and project disk space. Run `refract users admin <email>` to grant the role or `refract users report <email> [since]` for the same report as JSON.
- **Settings → Account → Export my data** downloads a ZIP with the account's current project files, Git history, chats, and settings. The project list marks items in the trash. Provider and sign-in credentials are excluded. Administrators can make the same archive with `refract users export <email> <file>`.
- Connecting GitHub works with no setup in `refract local` and the Mac app: they use Refract's own OAuth App (device flow) unless `REFRACT_GITHUB_CLIENT_ID` names another. There, Refract opens GitHub's page in the browser itself; a server, even one on loopback behind a reverse proxy, leaves that to the link in Settings.
- The macOS app is part of every release: a signed and notarized disk image per architecture (`Refract-arm64.dmg`, `Refract-amd64.dmg`) with its update feed, and a Homebrew cask (`brew install --cask use-refract/tap/refract-app`). A release fails instead of publishing an app that isn't signed and notarized. Uninstalling the app, even with `--zap`, keeps your projects and key.
- **Sign in with ChatGPT** in Settings → Assistant when Refract runs on your own computer (it listens on loopback): the server runs the sign-in, waits for ChatGPT's redirect on `127.0.0.1:1455` and stores the credential, with no terminal or file. `refract local` and the Mac app open the sign-in in the default browser; other servers, and either when that fails, show the link. Uploading a credential file from `refract login` still works, and is the way for servers elsewhere, including a loopback server behind a reverse proxy. Signing out cancels a sign-in still waiting, and reopening Settings shows a sign-in that finished meanwhile.
- Refract can read its encryption key, OpenID Connect client secret, SMTP URL and OpenAlex API key from files using the corresponding `REFRACT_*_FILE` variables. `refract users` and `refract local` also accept the encryption key from a file, and the systemd unit starts Refract directly with a systemd credential.
- `REFRACT_OUTBOUND` (`any` by default, or `public`) chooses whether AI provider base URLs and git remotes may reach loopback and private networks. With `public`, Refract checks at startup that git is 2.37 or later, and provider requests and redirects must use https. Link-local git remotes are always refused.
- Refract finds `tectonic`, `synctex`, `rg` and `git` in a bundled `libexec/refract` folder next to the executable (the executable's own folder on Windows) before the `PATH`, and runs them by absolute path; a bundled Git uses only its own helpers and templates. `REFRACT_TECTONIC_BIN`, `REFRACT_SYNCTEX_BIN`, `REFRACT_RG_BIN` and `REFRACT_GIT_BIN` override the lookup. The startup log shows where each was found, and the web app shows one notice when a tool is missing, saying what won't work, on whichever page opens first. On macOS and Linux a bundled tool in a folder that others can write, or that another user owns, is ignored. The same checks cover bundled Git's helpers and templates.
- `refract local` runs once per data folder: a second start opens the running one (or waits while it starts) instead of starting another, and `refract local --status` prints its state as one JSON line for programs that wrap Refract.
- `refract local --embedded` for programs that embed Refract (the desktop app): no browser, a free loopback port, one JSON line on standard output when ready (or when another instance runs, or when starting fails), a per-launch token (`--token-fd` or `REFRACT_EMBED_TOKEN`, never logged and removed from the environment) required as the `refract_embed` cookie on every request except `/healthz`, and a graceful stop when standard input closes. `local.lock`, `--status` and the `running` line say `"embedded":true` for such an instance, and a terminal `refract local` that finds one doesn't open the browser on it. See [docs/embedding.md](docs/embedding.md).
- `refract local --status` prints a JSON `error` line when it fails, instead of nothing.
- `window.refractFlush()` in the web app saves pending edits and tells whether everything was saved, for the desktop app to call before it stops the server.
- The macOS app updates itself with Sparkle 2 (**Refract → Check for Updates…**, automatic checks when the person agrees), from a feed per architecture published with the release and signed with an EdDSA key. Before it relaunches, the server stops the way it does on quit. A failed or interrupted download, or an update that doesn't verify, leaves the running app as it is. `scripts/make-appcast.py` writes the feed from the release's CHANGELOG section.
- Optional biber 2.17 for documents that load `biblatex` without `backend=bibtex`: Refract looks for a `tectonic-biber` (`REFRACT_BIBER_BIN`, the bundled `biber/` folder, the `PATH`; never a plain `biber`, whose version might not match the TeX bundle) and puts its folder on Tectonic's `PATH` and in the compile sandbox. A missing biber is logged at startup and explained by the document check, not by the missing-tools notice. `scripts/build-biber.sh` builds a relocatable Perl tree with biber for macOS and Linux (Linux in a pinned glibc 2.28 image, with libxml2 and libxslt linked statically), and the macOS and Linux tools archives, the `.deb`, the Linux tarball and the Docker image (built for its Alpine) now carry it under `biber/`, with its licences and the list of the CPAN modules inside. The offline TeX seed covers two `biblatex` documents, so they compile with no network.
- `refract local` compiles its first PDF offline: the tools ship a TeX seed (the LaTeX files the built-in templates in English and Spanish, a plain article and a common set of packages need), which `refract local` verifies and copies into `tectonic-cache/` in the data folder at startup and again if the cache is emptied. Updates refresh only changed files and never touch projects, the database or the key; the installation can be read-only. `REFRACT_TEX_SEED` chooses another seed or `none`; the seed is skipped when `REFRACT_TECTONIC_BUNDLE` names another bundle or the compile sandbox is on. A document that needs a package that isn't cached says so when offline and keeps your text. Closes #92.

### Changed

- The README is now a short introduction for people new to Refract or LaTeX, with step-by-step installation for macOS, Windows, Linux and Docker and new screenshots. The full documentation moved to `docs/`: installation, a user guide, AI models, self-hosting (with a Docker Compose and Caddy example), configuration, security, troubleshooting, development and embedding. `make screenshots` regenerates the README's screenshots.
- Typing in large documents is faster. On a 300 KB file next to its 120-page PDF, main-thread script time per keystroke went from about 18 ms to 6 ms when typing quickly: the workspace no longer re-renders the PDF pages on every key, the sticky headers read the document about five times faster and wait for typing to pause, and word limits store the file's text only when a limit on a selected fragment needs it. The PDF viewer reads page sizes in one batch after a compile, and finished assistant messages are not re-parsed while a reply streams.
- The server sends the web app's scripts and styles gzipped to browsers that reach it over a network or through a reverse proxy, cutting a first visit from about 3.3 MB to 1.1 MB. Requests from the same computer (`refract local`, the desktop app) get the files as before.
- After a save, the server re-reads labels and bibliography entries only from files whose content changed, so completion refreshes quickly in large projects.
- Built with Go 1.27.5, which fixes vulnerabilities in Go's `net/http`, its HTTP/2 support and `encoding/json` (GO-2026-7038, GO-2026-7049, GO-2026-7051, GO-2026-7052).
- With `REFRACT_AUTH=cloudflare`, Refract warns at startup if the compile queue wait is unlimited or the wait and compile timeout together exceed 95 seconds. The warning suggests settings that fit within the threshold.
- Refract moved to the [Use-Refract](https://github.com/Use-Refract) organization: the repository is `Use-Refract/Refract`, and the Docker image is published as `ghcr.io/use-refract/refract` (images up to v0.2.0 stay at `ghcr.io/ponytojas/refract`). The macOS app looks for updates in the new repository; old links redirect. The Homebrew tap moved too: `brew install use-refract/tap/refract` (taps added as `ponytojas/tap` keep updating through GitHub's redirect).
- `refract login` points to **Settings → Assistant** and no longer tells you to set `REFRACT_ALLOWED_SUBJECT`, which stays optional. When plan usage isn't granted, the app says to sign in again instead of naming the command.
- Sign in with ChatGPT is stricter: the sign-in address no longer carries a token, token responses and refreshed ID tokens are verified (a rotation cut short by a restart or a key-server outage resumes without a new login), the local callback ignores stray or malformed requests, a failed code exchange reuses the issued registration, sign-out retries revocation once, and ChatGPT requests don't follow redirects or retry a usage limit.
- A failed database upgrade now says that nothing was changed and where the copy from before the upgrade is (`refract.db.pre-upgrade`).
- `refract local` keeps its secret key in the system credential store (macOS Keychain, Secret Service on Linux, Windows Credential Manager), one item per data folder, and falls back to an owner-only `secret.key` in the data folder when no store can be reached, saying so in the log. An existing `secret.key` is kept. If the key is gone from the store for a data folder that was used before, Refract logs that stored credentials can't be read instead of failing.
- Upgrading `refract local`: it now compiles with the seed's pinned bundle (TeX Live 2022) in `tectonic-cache/` in the data folder, no longer with Tectonic's default bundle in Tectonic's own cache folder. Packages downloaded before belong to another bundle, so they can't be reused: a document that needs one downloads it again (or says "Needs a download" offline). Tectonic's old cache is left untouched and the log names it; to keep using it, set `TECTONIC_CACHE_DIR` and `REFRACT_TECTONIC_BUNDLE` yourself, or `REFRACT_TEX_SEED=none`.

### Fixed

- Adding a citation could, in a rare race, overwrite a save of the same `.bib` file made at that moment. The bibliography is now read and written under the project's lock, like every other write, so the save waits and then reports the file changed instead of being lost; the project also shows as updated.
- The README's Docker command for trying Refract passed `REFRACT_SECRET_KEY` twice, the second time a fresh random key, so the kept `refract.key` was never used and saved credentials couldn't be read after the container was recreated. It now uses `refract.key` only.
- On macOS 13 and early macOS 14 (Safari before 17.4), the Mac app showed no PDF: pdf.js now needs `Promise.withResolvers` ("Could not load the PDF: TypeError: undefined is not a function") and `ArrayBuffer.prototype.transferToFixedLength` (without it every page came out blank). Both are polyfilled on the page and in pdf.js's worker.
- Signing in to ChatGPT when its port is taken could keep showing "waiting" for a moment after the error, because the error was returned before the sign-in's state was recorded.
- The sidebar tabs (Files, Chats, Search) no longer cut their labels off: when the sidebar is too narrow for every label (as it is by default), the active tab keeps its label and the others show their icon, with their name in the tooltip and for screen readers.
- The PDF viewer works in browsers that are a year or two old (for example Edge 137, or Safari before 18.2, the system web view of an older macOS), where every PDF failed with "toHex is not a function" although the compile succeeded.
- After a restore with a different `REFRACT_SECRET_KEY`, credentials that can't be read back no longer lock the account out: API providers, ChatGPT, the GitHub account and project remotes show as not connected and can be connected again (Settings explains it for API providers), instead of failing with a server error. The log names each unreadable credential once.
- A second `refract local` (or `--status`) started while the first one was writing its lock file could report that it "has not recorded an address" instead of waiting for it to finish starting.
- A compile that produces the PDF despite TeX errors now saves a version in the history too. Documents imported from Prism often keep a recoverable error on every build, and until now their history never grew.

### Removed

- Removed `REFRACT_MODE`. Refract refuses to start while it has a non-empty value. If you used `saas`, set `REFRACT_PROFILE=team` for compile isolation and `REFRACT_OUTBOUND=public` for outbound restrictions, then follow the [migration guide](docs/self-hosting.md#upgrading-from-02) before removing the variable and restarting.

## [0.2.0] - 2026-11-20

### Added

- `refract local` runs Refract on your own computer with no configuration: data in the per-user data folder (`REFRACT_DATA_DIR` still overrides it), a secret key created on first run as an owner-only `secret.key` in that folder and reused after (`REFRACT_SECRET_KEY` takes precedence), no sign-in, listening on loopback only (127.0.0.1:8080 by default, or a free port when it is taken; `--port`, or `REFRACT_ADDR` on 127.0.0.1 or ::1, chooses another), and it opens the browser once the server answers (`--no-browser` to skip). Logs are readable lines on a terminal.
- Citation checks scoped to the selected main document, its included sources and loaded bibliographies, for missing keys, duplicate or incomplete bibliography entries, unused entries and optional online DOI verification; source metadata corrections from doi.org/arXiv are shown as editor proposals, with Spanish translations.
- A word count for the current source or PDF selection (toggle **Word count** in the account menu) and word limits for sections, so you can keep each one within its budget.
- `REFRACT_PROFILE=team` for people who must not read each other's files: it requires sign-in, runs every compile in the compile sandbox and refuses to start, saying what is missing, when it can't isolate them. The default, `REFRACT_PROFILE=personal`, warns at startup when several accounts compile without isolation.
- Document and hierarchical section word counts in the outline, following included files and the existing counter/title preferences.
- PDF search with highlighted matches, previous/next navigation, keyboard controls and parallel page indexing. Reading and zooming preserve your position, recompiling keeps the selected match number, and search buttons work with the keyboard.
- Return links beside cited PDF bibliography entries, with a choice of occurrences for references cited multiple times.
- Built-in templates offer English and Spanish, defaulting to the interface language, and generate separate section files assembled by `main.tex`, with folder and section filenames in the selected language.
- Project templates: styled article, thesis, widescreen Beamer presentation, letter and one-page CV starters with editable metadata, structured sample content and examples of tables and references; save private templates from your projects and reuse independent copies with their selected main file.
- LaTeX completion in the editor: common commands and environments (`\begin{…}` closes itself), `\ref` and friends from the project's labels, `\cite` from its `.bib` files, and file paths in `\input`, `\include` and `\includegraphics`. Commands and environments show their arguments and a short description, the arguments stay in view while filling them in, and citations show the author, year and title of each work.
- `REFRACT_MODE=selfhost|saas` says whether Refract runs as a self-hosted install (the default) or as the hosted service. The hosted service doesn't offer the ChatGPT plan: Settings → Assistant shows API providers only.
- A document outline under the file tree: the sections of the main file and the files it `\input`s or `\include`s, indented by level. Click a heading to jump to it; the one containing the cursor is highlighted, and it refreshes on save. Headings are also in the command palette (<kbd>⌘K</kbd>, **Go to section…**).
- Project instructions: a `REFRACT.md` at the project root that the assistant and quick actions always follow (style, spelling, notation, what not to touch). Open or create it from the project menu; ask the assistant to remember something and it proposes an edit to it.
- Before an upgrade changes the database, Refract keeps a copy of it as `refract.db.pre-upgrade`, and an older Refract refuses to open a database a newer version has upgraded.
- Refract records the tokens each model call uses, per account and model (never the text), and shows this month's total in the account menu (per model on hover) and in **Settings → Assistant → Token usage**.
- Deleting a project moves it to the trash for 30 days instead of removing it at once. Undo from the notification, or restore or delete forever from the new Trash page; projects older than 30 days in the trash are deleted for good.
- A project open in the workspace when it goes to the trash (from another tab or device) becomes read-only with a banner and a Restore button: unsaved edits are kept and saved on restore, and if the project was deleted for good meanwhile, you can copy the unsaved text.
- On the hosted service (`REFRACT_MODE=saas`), each account has a plan that limits its projects, storage (with history) and assistant turns. `refract users plan` sets it. Self-hosted installs have no limits.
- Accounts can be created and managed by their owners. With `REFRACT_AUTH=builtin`, a mail server (`REFRACT_SMTP_URL`, `REFRACT_MAIL_FROM`) and `REFRACT_PUBLIC_URL`, `REFRACT_SIGNUP=open` adds a sign-up page; there is a confirmation email for new addresses, a "Forgot your password?" reset by email, and **Settings → Account** to confirm the address, choose the language of the emails, change the password and delete the account with everything in it, projects in the trash included. Links in emails work once, expire after 24 hours (confirming) or 1 hour (resetting) and are plain text, in English or Spanish.
- `REFRACT_AUTH=builtin` is the new name of `REFRACT_AUTH=password`, which keeps working.
- `REFRACT_SANDBOX=bwrap` runs every compile in a [bubblewrap](https://github.com/containers/bubblewrap) sandbox: no network, a read-only view of the system and of the project being built, and limits on CPU, memory, processes and file size. It needs the TeX bundle as a local folder: `packaging/server/prepare-bundle.sh` prepares it, and `packaging/server/refract.service` is a systemd unit for the hosted service. Refract checks it at startup by compiling a small document.
- `REFRACT_COMPILE_WORKERS` and `REFRACT_COMPILE_MAX_WAIT` set how many compiles run at once and how long one waits for its turn.
- Sticky scroll in the editor: the enclosing LaTeX sections and environments stay at the top while you scroll, drawn like their own lines and pushed out smoothly as the next one arrives. On by default; turn it off in **Settings → Editor**.
- A **Download PDF** button in the preview's header.
- Settings → Account lists the browsers signed in to the account (device, last activity, address) and signs out one of them or all the others. Sessions now also end after 7 days without use, besides 30 days after signing in, and over https the cookie is named `__Host-refract_session`; the upgrade itself signs nobody out (sessions keep their original 30-day end).

### Changed

- Refract listens on `127.0.0.1:8080` by default, so a server started without `REFRACT_ADDR` is reachable from this computer only. Set `REFRACT_ADDR=:8080` to listen on every interface; the container image already does, so there `-p` decides the mapping on the Docker host, and containers on a shared Docker network can still connect.
- **Compile** and its main file menu moved from the editor's tab row to the preview's header, beside the compile status.
- Changing the password moved from Settings → General to the new Settings → Account.
- Until an address is confirmed, an account that signed up can sign in but can't create or import projects. Existing accounts, and those added with `refract users add`, count as confirmed.
- With `REFRACT_MODE=saas` and `REFRACT_AUTH=builtin`, `REFRACT_SIGNUP=open` is refused until the terms and privacy policy people accept at sign-up exist: keep the default (`closed`) and add accounts with `refract users add`.
- Each account compiles one project at a time, in every mode: with `REFRACT_AUTH=none` everyone is the same account, so compiles of different projects now run one after another. When the server is busy, a compile waits up to `REFRACT_COMPILE_MAX_WAIT` and then answers "the server is busy, try again in a moment" (the assistant is told to try again).

### Fixed

- PDF contents, citations and cross-references now navigate to their destination in the preview; website and email links are clickable too.
- Citations added from Refract go to the bibliography next to the main file when it is in a subfolder, so they reach the PDF (#13).
- When no file loads a bibliography yet, the setup hint after citing (in the editor and from the assistant) names the `.bib` relative to the main file's folder, as `\bibliography` resolves it.
- Citing ignores a commented-out `\bibliography` or `\addbibresource`, uses the first usable name of a list such as `\bibliography{a,b}`, and drops spaces from `\bibliography` names as LaTeX does (`{my refs}` is `myrefs.bib`).
- When no file loads a bibliography yet and the main file is in a subfolder, citations go to a `.bib` in that folder if there is one, before any other `.bib` in the project.
- Stopping the server waits for requests in flight (up to 10 s) and for auto-pushes in progress, and lets running assistant turns record that they were stopped, instead of closing the database under them. Give Docker time for it with `docker run --stop-timeout 30`.
- Starting Refract for the first time while a `refract users` command runs no longer fails with "database is locked".
- Compiling, accepting assistant changes, restoring history, pulling and auto-push no longer fail at random when they touch the same project at the same moment, and a turn can't be accepted and rejected at once.

### Security

- Downloading the PDF or the log no longer follows symbolic links: a project whose build folder, or an output in it, was a link (a pulled repository can contain one) could serve a file from outside the project. Downloads now open them like the compiler does: no part of `.refract/build` may be a link or junction, the output must be a regular file, and anything else answers "not built yet". On Unix each part is opened relative to the one before without following links. On Windows each part is opened relative to the handle of the one before and can't resolve outside it, so a part swapped for a link after its check still can't lead outside the project. CI runs these tests on Windows.
- Refract answers only to the host names it expects and refuses others with 421 Misdirected Request, so a website can't reach a local Refract through DNS rebinding. `localhost`, the loopback addresses and the host of `REFRACT_PUBLIC_URL` are always allowed; `REFRACT_ALLOWED_HOSTS` adds more. A server listening on an address other computers can reach with neither setting still accepts any name, with a warning in the log. Changes requested with another site's `Origin`, or with a malformed or repeated one, are refused with 403. `REFRACT_AUTH=none` on an address other computers can reach (judged by the address actually bound) now refuses to start unless allowed hosts are set (the Docker quick start adds `REFRACT_ALLOWED_HOSTS=localhost`); an invalid `REFRACT_PUBLIC_URL` now stops startup; `make dev` listens on `127.0.0.1`. Behind a proxy that rewrites `Host`, set `REFRACT_PUBLIC_URL`.
- OpenID Connect refuses an email the provider reports as not verified. For an account made by a sign-up nobody confirmed, the provider must also report it as verified; then it takes the account over, and everything the sign-up attached goes: password, sessions, links, AI provider keys, ChatGPT and GitHub connections, usage and projects, so someone who registered another person's address can't keep anything. An account that has a password can only be signed in to by a provider that reports `email_verified` as true, so providers that leave the claim out (some Microsoft Entra setups) can't sign in to it; binding identities to issuer and subject is planned. Resetting the password or confirming through a link on a never-confirmed account does the same clean-up.
- A person's pending password-reset and confirmation links are no longer cancelled when someone else asks for a new one (the newest 3 of each kind stay valid), and once an address has had its 3 emails in 15 minutes, further requests answer as usual but send nothing, so the answer says nothing about the address. Known limit: someone who keeps requesting emails for an address can still keep its owner from receiving a new link until the window passes (the owner's links already sent keep working); the 20 per network address limit and `refract users unlock <email>` are the tools against it.
- Sign-up, password reset and resending a confirmation do their account work after answering, so the request takes the same path for addresses with and without an account.
- With `REFRACT_MODE=saas`, Refract refuses to start without `REFRACT_SANDBOX=bwrap`, or if `REFRACT_COMPILE_MAX_WAIT` plus `REFRACT_COMPILE_TIMEOUT` is over 95 s.
- Every API route that touches a project, chat, turn or file goes through one authorization check, declared with the route; without a signed-in user nothing is reachable. Auto-push and assistant turns check again, as the user who started them, before they write. Projects left without an owner after the first account was created stay unreachable.
- A saved git token is only sent to the host and port it was saved for (changing the remote to another host asks for a new one), the GitHub account's token only to GitHub, and git follows no redirect while sending a token: a renamed or moved repository needs its new URL. Git network commands run without the server's `GIT_*` environment, and a project whose own git configuration (worktree and included files too) has `url`, `http`, `include` or `credential` settings is refused.
- Release images are pushed by digest, scanned for vulnerabilities (Syft and Grype) and only then tagged; a Critical finding without a reviewed exception stops the release. Each release carries the scan report and SBOMs.
- A failed request to OpenAlex no longer includes the server's OpenAlex key in the error shown to the user or sent to the assistant's model.
- Built with Go 1.27.4, which fixes a crash of the HTTP server in Go's `net/http` (GO-2026-6859).
- With `REFRACT_MODE=saas`, Refract refuses to start without sign-in (`REFRACT_AUTH=none`) or without an https `REFRACT_PUBLIC_URL`.
- With `REFRACT_MODE=saas`, AI providers and git remotes can only reach public addresses: loopback, private and metadata addresses are refused at every connection, Ollama isn't offered, base URLs must be https, and git connects only to the addresses it checked, without following redirects.

## [0.1.2] - 2026-10-27

### Added

- Install the CLI on macOS with `brew install ponytojas/tap/refract`.
- Debian/Ubuntu CLI packages for amd64 and arm64, with no server service or LaTeX dependencies.
- Homebrew formula and WinGet manifests generated from each release's archives and checksums.
- CLI smoke tests on macOS, Linux and Windows before publishing release assets, plus packaging tests in CI.
- Optional automatic Homebrew tap updates for stable releases.

## [0.1.1] - 2026-10-27

### Fixed

- The Docker image is published. The release check for 0.1.0 asked SyncTeX for a relative file name, failed, and stopped that version's image before it reached the registry. The application is the same as in 0.1.0.

## [0.1.0] - 2026-10-27

The first release: a self-hosted LaTeX workspace with an AI assistant.

### Editor and PDF

- LaTeX editor with tabs, autosave and syntax highlighting.
- Compilation with Tectonic, which fetches the packages a document needs; errors and warnings listed with file and line, each with **Fix with AI**.
- Named `fontspec` families (`\setmainfont{Open Sans}`) work without changing the document: Refract uses the project's own font files, the TeX bundle's Latin Modern and TeX Gyre, or downloads the family from Google Fonts (`REFRACT_FONT_DOWNLOADS=0` turns downloads off). By [Lorena Jimenez](https://github.com/Lorena-J) in [#1](https://github.com/Use-Refract/Refract/pull/1).
- PDF preview with SyncTeX in both directions (<kbd>⌘J</kbd>, and <kbd>⌘</kbd>-click in the PDF), and a right-click menu in the PDF.
- Command palette (<kbd>⌘K</kbd>) and a shortcut overlay.
- English and Spanish interface, light and dark themes, installable as an app from the browser.
- Smooth transitions between pages, without reloads.

### Assistant

- An agent that reads, searches, edits and compiles the project in a separate git worktree, and hands back its changes as a review: accept or reject all at once or file by file.
- Shows the model's reasoning when the model provides it; each chat remembers its model and reasoning level.
- Quick actions on a selection (improve, shorten, fix grammar, table, explain, free instruction) shown as inline word diffs.

### References

- Finds published papers (OpenAlex) and arXiv preprints that support a passage, and places `\cite` as a change to review.
- Bibliography entries always come from the publisher's or arXiv's metadata.

### Projects, history and sync

- Import Prism exports (.zip) and folders; export any project as a .zip.
- Every project is a git repository: history with diffs, and restoring a file or the whole project.
- Push and pull to any https git remote, or to GitHub repositories picked or created from Refract; optional auto-push.

### AI models

- Your ChatGPT plan through "Sign in with ChatGPT" (`refract login`).
- API keys for OpenAI, Anthropic, Google Gemini, OpenRouter, Mistral, DeepSeek, xAI and Groq; local models through Ollama; any OpenAI-compatible endpoint.
- One model picker for all of them, grouped by provider, with search and the reasoning levels each model supports.

### Accounts and security

- Several users, each with their own projects, chats and connections.
- Sign-in through Cloudflare Access, Refract's own sign-in page (passwords, and optionally OpenID Connect), or no sign-in on a private network.
- `refract users` to add, rename, sign out, unlock and remove accounts.
- Sign-in attempts limited per account and per address; credentials and API keys encrypted at rest; a strict Content-Security-Policy.

### Distribution

- `refract` binaries for macOS, Linux and Windows (amd64 and arm64).
- A Docker image for amd64 and arm64 on GitHub Container Registry, with Tectonic and SyncTeX included.

[Unreleased]: https://github.com/Use-Refract/Refract/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/Use-Refract/Refract/compare/v0.2.0...v1.0.0
[0.2.0]: https://github.com/Use-Refract/Refract/compare/v0.1.2...v0.2.0
[0.1.2]: https://github.com/Use-Refract/Refract/releases/tag/v0.1.2
[0.1.1]: https://github.com/Use-Refract/Refract/releases/tag/v0.1.1
[0.1.0]: https://github.com/Use-Refract/Refract/releases/tag/v0.1.0
