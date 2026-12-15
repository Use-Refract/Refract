# Development

How to work on Refract's code. [AGENTS.md](../AGENTS.md) has the same path step by step (written so that you or an AI coding agent can follow it) and the conventions to follow; [CONTRIBUTING.md](../CONTRIBUTING.md) explains how to propose a change.

## Prerequisites

| Tool | Check | Notes |
|---|---|---|
| Go 1.27 | `go version` | <https://go.dev/dl/> |
| Node.js 24 | `node --version` | <https://nodejs.org> |
| git | `git --version` | Projects are git repositories. |
| ripgrep | `rg --version` | The assistant's search tool. |
| Tectonic | `tectonic --version` | Compiles LaTeX. macOS: `brew install tectonic`. |
| synctex | `synctex help` | Optional: only for jumping between source and PDF. Comes with TeX Live and MacTeX. |
| biber 2.17 | | Optional, for `biblatex` with `backend=biber`: build it with `scripts/build-biber.sh <dir>` and set `REFRACT_BIBER_BIN=<dir>/biber/tectonic-biber`. |
| Google Chrome | | For the browser tests. |
| Playwright WebKit | | For `make e2e BROWSER=webkit`: `cd web && npx playwright install webkit`. |

Packaging tests also use Python 3.11+; `dpkg-deb` is optional locally and required in Linux CI.

## Run it

```sh
git clone https://github.com/Use-Refract/Refract.git
cd Refract
make dev
```

`make dev` installs the web dependencies on first run, creates a development key in `data/dev.key`, and starts the API on `127.0.0.1:8080` (`REFRACT_ADDR` overrides) and Vite on `:5173`, with no sign-in and data in `./data`. Open <http://localhost:5173>.

```sh
make dev AUTH=builtin                     # the same, with the sign-in page
make users ARGS="add you@example.com"     # accounts in the development data
make login                                # refract login, for ChatGPT
make test                                 # go vet, Go tests and web unit tests
make e2e                                  # build, then the Playwright browser tests in Chrome
make e2e BROWSER=webkit                   # the same in WebKit, the engine of the macOS app
make e2e BROWSER=all                      # both, as CI does
make docker                               # images for amd64 and arm64, each smoke-tested
make screenshots                          # regenerate the README's screenshots in assets/screenshots/
```

Before calling a change done, also run `cd web && npx tsc --noEmit && npm run fmt && npm run lint`.

`REFRACT_E2E_PORT` and `REFRACT_E2E_MODEL_PORT` move the browser tests off ports 18090 and 18091, to run two checkouts side by side. After `make build`, `npx playwright test` from `web/` runs them in Chrome, or in WebKit with `REFRACT_E2E_BROWSER=webkit`. Results go to `web/test-results/`.

## How it's built

- **Server:** Go's standard HTTP server, SQLite ([modernc.org/sqlite](https://modernc.org/sqlite), no cgo), git through the git command line, [go-oidc](https://github.com/coreos/go-oidc) for Cloudflare Access and OpenID Connect, and [GoAI](https://github.com/zendev-sh/goai) for API-key providers.
- **Web app:** React, TypeScript, Vite, Tailwind CSS, [Base UI](https://base-ui.com), CodeMirror 6 and PDF.js, embedded in the Go binary.
- **Compilation:** [Tectonic](https://tectonic-typesetting.github.io) with a pinned bundle, and SyncTeX for source ↔ PDF positions.

| Directory | What it holds |
|---|---|
| `cmd/refract` | The binary: HTTP API, wiring, and the `local`, `login` and `users` commands |
| `internal/projects` | Projects as git repositories: files, imports, history, worktrees, remotes |
| `internal/compile` | Tectonic runs, log parsing, SyncTeX, the TeX seed and the sandbox |
| `internal/agent`, `internal/assistant` | The assistant's tool loop; chats, turns and reviews |
| `internal/ai`, `internal/siwc`, `internal/providers` | The AI interface, the ChatGPT plan, and API-key providers |
| `internal/quick`, `internal/cite`, `internal/openalex`, `internal/arxiv`, `internal/refs` | Quick actions and citations |
| `internal/auth`, `internal/users` | Sign-in modes, accounts and sessions |
| `internal/store` | SQLite, migrations and encrypted settings |
| `internal/tools` | Finding and trusting the bundled tools |
| `web/` | The web app |
| `macos/` | The macOS app: a Swift shell around the server |
| `packaging/` | Package rules, the TeX seed, the server's systemd unit |
| `scripts/` | Build, packaging, smoke-test and scanning scripts |

## The macOS app

`Refract.app` is a Swift app (AppKit and a `WKWebView`, macOS 13 or later) that runs `refract local --embedded` ([Embedding Refract](embedding.md)) as a child process with its own copies of Git, Tectonic, SyncTeX, ripgrep and biber, and shows the web app. It uses the same data folder as `refract local`. Logs are in `~/Library/Logs/Refract/`.

You need a Mac with Xcode (its command line tools are enough), Go and Node.js:

```sh
make mac           # build/mac/<arch>/Refract.app, signed ad hoc
open build/mac/arm64/Refract.app
make mac-test      # the lifecycle tests (swift test)
```

The first `make mac` compiles the bundled tools with `scripts/build-tools.sh` (a few minutes, cached in `build/mac/cache`). Set `TOOLS_ARCHIVE=<refract-tools-...-darwin-<arch>.tar.gz>` to use an archive you already have. To stop at the Swift part, `cd macos && swift build`. Signing, notarization, updates and the disk image are described in [macos/README.md](../macos/README.md).

## CI and releases

Every push to `main` and every pull request runs the Go tests (with the race detector), the web tests and the browser tests in Chrome and WebKit (`.github/workflows/ci.yml`). Changes to `macos/` also run its Swift tests on a macOS runner (`macos.yml`), and changes to the sandbox run the team profile end to end (`team-sandbox.yml`, also weekly).

Pushing a tag such as `v1.0.0` (`release.yml`):

- builds `refract` for macOS, Linux and Windows (amd64 and arm64) and the bundled tools, and publishes the archives with checksums on GitHub Releases;
- builds the Windows x64 zip, the Debian packages and the Linux archives with their tools;
- builds the signed, notarized and stapled Mac app for both architectures (`macos-app.yml`) with its update feeds. The release fails rather than publish an app signed ad hoc ([macos/README.md](../macos/README.md#signing-and-notarization));
- builds, smoke-tests and scans the Docker image for amd64 and arm64 before publishing it to GitHub Container Registry;
- writes the Homebrew formula and cask and the WinGet manifests, and updates the Homebrew tap for stable releases;
- runs CLI smoke tests on macOS, Linux and Windows before publishing.

A tag with a `-` (such as `v1.1.0-rc.1`) is a prerelease: it gets no `latest` image tag and no update feed. [Packaging](../packaging/README.md) describes the packages and the manual publication steps.

### Release image scanning

Each architecture's image is pushed by digest only, with no public tag, and then scanned exactly as pushed. The public tags move to those digests only once both architectures pass, and the GitHub release waits for the scan. `security.yml` runs the same gate on every pull request, on `main` and weekly, against an image it builds and never pushes.

- **What is scanned.** [Syft](https://github.com/anchore/syft) lists everything in the image as an SBOM (Alpine's packages and the Go modules in `refract`). [Grype](https://github.com/anchore/grype) matches it against vulnerability databases. `scripts/install-scanners.sh` installs both at pinned versions and checks their checksums.
- **What it can't see.** Tectonic (a static Rust binary checked against a pinned SHA-256) and SyncTeX (built from a pinned commit, statically linked with Alpine's zlib) carry no package metadata. The report lists them with their pins; check [Tectonic's advisories](https://github.com/tectonic-typesetting/tectonic/security/advisories), the Rust crates it uses ([RustSec](https://rustsec.org)) and zlib's advisories by hand when either changes and before each release.
- **What blocks.** A Critical finding stops the release, unless `security/image-scan-exceptions.json` has a reviewed exception for it. Other findings are listed and don't block.
- **Recording an exception.** Add an entry with the vulnerability's id (as Grype reports it), the package, why it can't be exploited in Refract (or why waiting for a fix is acceptable), your GitHub login and the dates of the review and of expiry (at most 90 days apart), through a pull request. An expired or incomplete entry blocks the gate until someone reviews it again.
- **The report.** Each architecture's `refract-image-<version>-<arch>-scan.tar.gz` has `report.md`, both SBOMs, Grype's full results and `image.txt` with the digest it covers. It is attached to the GitHub release and kept for 90 days as a workflow artifact. Run it locally with `scripts/scan-image.sh <image> <folder>`.
