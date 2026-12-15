# Configuration reference

Refract is configured with environment variables. `refract local` and the desktop apps need none; a server needs at least `REFRACT_SECRET_KEY` and `REFRACT_AUTH` ([Self-hosting](self-hosting.md)).

- [Environment variables](#environment-variables)
- [Read secrets from files](#read-secrets-from-files)
- [Where Refract finds its tools](#where-refract-finds-its-tools)
- [Command line](#command-line)

## Environment variables

### Essentials

| Variable | Purpose |
|---|---|
| `REFRACT_SECRET_KEY` | **Required for the server**, here or in `REFRACT_SECRET_KEY_FILE`. 32 bytes, base64 (`openssl rand -base64 32`). Encrypts stored credentials and keys. |
| `REFRACT_AUTH` | `cloudflare` (default), `builtin` (Refract's own sign-in; `password` still works) or `none`. See [Choose how people sign in](self-hosting.md#choose-how-people-sign-in). |
| `REFRACT_PUBLIC_URL` | The address people open Refract at, e.g. `https://refract.example.com`. Its host passes the host check. Needed for OpenID Connect and for the links in emails. |
| `REFRACT_DATA_DIR` | Where projects, the database and caches live. Default `/data` for the server; `refract local` uses your [user data folder](install.md#where-your-data-is-and-how-to-back-it-up). |
| `REFRACT_ADDR` | Listen address. Default `127.0.0.1:8080`, this computer only. The container image sets `:8080` (every interface). Use `:8080` or a LAN address to serve other computers directly. |
| `REFRACT_ALLOWED_HOSTS` | Extra host names or IP addresses people open Refract at, comma-separated, e.g. `refract.lan,192.168.1.20` (a port is ignored). `localhost`, `127.0.0.1`, `[::1]`, `*.localhost` and the host of `REFRACT_PUBLIC_URL` are always allowed; other names get `421`. When Refract listens on an address other computers can reach and neither this nor `REFRACT_PUBLIC_URL` is set, any name is accepted with a warning, and `REFRACT_AUTH=none` refuses to start. An invalid entry stops startup. |
| `REFRACT_PROFILE` | `personal` (default) or `team`, for people who must not read each other's files. `team` requires sign-in and the compile sandbox. See [Run it for a team](self-hosting.md#run-it-for-a-team). |

### Sign-in and accounts

| Variable | Purpose |
|---|---|
| `REFRACT_CF_TEAM_DOMAIN`, `REFRACT_CF_AUD` | Cloudflare Access team domain and application AUD tag. |
| `REFRACT_OIDC_ISSUER`, `REFRACT_OIDC_CLIENT_ID`, `REFRACT_OIDC_CLIENT_SECRET` | Your OpenID Connect provider's issuer URL and Refract's client credentials there. |
| `REFRACT_OIDC_NAME` | Label of the sign-in button: *Continue with …*. Default `SSO`. |
| `REFRACT_OIDC_ALLOWED` | Comma-separated emails and `@domains` that may create an account by signing in with OpenID Connect. Empty: existing accounts only. |
| `REFRACT_SIGNUP` | `open` or `closed` (default): whether people can create their own account. Only with `REFRACT_AUTH=builtin`, and needs mail. See [Let people sign up](self-hosting.md#let-people-sign-up). |
| `REFRACT_SMTP_URL` | The mail server, `smtp://user:pass@host:587` (URL-encode special characters). STARTTLS is required except to `localhost`, `127.0.0.1` and `::1`. |
| `REFRACT_MAIL_FROM` | The sender, e.g. `Refract <no-reply@refract.example.com>`. Set both mail variables or neither. |

### AI and integrations

| Variable | Purpose |
|---|---|
| `REFRACT_MODEL_AGENT` | Default model for the assistant, until a person picks one. |
| `REFRACT_MODEL_QUICK` | Default model for quick actions and citations. |
| `REFRACT_ALLOWED_SUBJECT` | The only ChatGPT account accepted (printed by `refract login`). |
| `REFRACT_GITHUB_CLIENT_ID` | Client ID of your GitHub OAuth App, to connect GitHub accounts. See [Connect GitHub](self-hosting.md#connect-github). |
| `REFRACT_OPENALEX_API_KEY` | A free [OpenAlex key](https://openalex.org/settings/api). Without one, paper searches share a small daily budget per IP address. |
| `REFRACT_OUTBOUND` | `any` (default) or `public`. See [below](#refract_outbound). |
| `REFRACT_FONT_DOWNLOADS` | `0` turns off Google Fonts downloads; project, TeX bundle and cached fonts still work. |

### Compiling

| Variable | Purpose |
|---|---|
| `REFRACT_COMPILE_TIMEOUT` | Seconds per compile. Default 90. |
| `REFRACT_COMPILE_WORKERS` | Compiles running at once, across all accounts. Default: the number of CPUs minus one, at least 1. Each account runs one compile at a time. |
| `REFRACT_COMPILE_MAX_WAIT` | Seconds a compile waits for its turn before the server answers "busy". Default 20; 0 waits without limit. With `REFRACT_AUTH=cloudflare`, Refract warns if the wait is unlimited or the wait plus the timeout exceeds 95 seconds. |
| `REFRACT_SANDBOX` | `none` (default) or `bwrap`: run every compile in the [sandbox](self-hosting.md#compile-sandbox). `REFRACT_PROFILE=team` turns it on. |
| `REFRACT_TECTONIC_BUNDLE` | The Tectonic bundle: a URL (pinned in the image) or a local folder (required with the sandbox). With `refract local`, unset means the [TeX seed](install.md#offline-first-pdf)'s bundle; naming another one turns the seed off. |
| `TECTONIC_CACHE_DIR` | Tectonic's cache folder. `refract local` and the Docker image use `tectonic-cache/` in the data folder; otherwise Tectonic's own default. |
| `REFRACT_TEX_SEED` | `refract local` only: the folder of the TeX seed to copy into the compile cache, or `none`. Default: `tex-seed/` in the bundled tools folder, when it is there and trusted. |
| `REFRACT_TECTONIC_BIN`, `REFRACT_SYNCTEX_BIN`, `REFRACT_RG_BIN`, `REFRACT_GIT_BIN` | Use this program instead of the one [Refract finds](#where-refract-finds-its-tools). A path, or a name looked up on the `PATH`. If it isn't runnable, the tool counts as missing. |
| `REFRACT_BIBER_BIN` | A `tectonic-biber` executable (biber **2.17**, the version the TeX bundle's biblatex needs) for documents that load `biblatex` without `backend=bibtex`. See [biber](#biber). |

### REFRACT_OUTBOUND

Whether addresses people supply (AI provider base URLs, git remotes) may reach loopback and private networks.

- **`any`** (default): AI providers may use `http://` or `https://` addresses on loopback and private networks (local models, Ollama). Git remotes (always `https://`) may be on private networks.
- **`public`** (suits a team on a shared network): provider base URLs must be public `https://` addresses, and every provider request and redirect must be `https://`, also for providers saved earlier. Ollama isn't offered. Loopback, private, shared (CGNAT) and reserved addresses are refused on every connection, and proxy settings are ignored. Git remotes are resolved, checked and pinned to public addresses without redirects (needs git 2.37 or later; Refract won't start with an older one).
- **In both modes**, link-local addresses (169.254.0.0/16, fe80::/10, such as cloud metadata services) are refused: for providers on every connection, and for git remotes when the URL's address, or what its host name resolves to when a push or pull starts, is link-local.

Any other value stops startup.

## Read secrets from files

Set the usual variable to the secret, or its `_FILE` counterpart to a file that holds it. Refract trims whitespace around the contents, including the trailing newline. Setting both, or pointing to an unreadable file, stops startup.

| Secret value | File path |
|---|---|
| `REFRACT_SECRET_KEY` | `REFRACT_SECRET_KEY_FILE` |
| `REFRACT_OIDC_CLIENT_SECRET` | `REFRACT_OIDC_CLIENT_SECRET_FILE` |
| `REFRACT_SMTP_URL` | `REFRACT_SMTP_URL_FILE` |
| `REFRACT_OPENALEX_API_KEY` | `REFRACT_OPENALEX_API_KEY_FILE` |

For example, with a Docker secret named `refract_key`, set `REFRACT_SECRET_KEY_FILE=/run/secrets/refract_key`. The included systemd unit uses `LoadCredential=` and points `REFRACT_SECRET_KEY_FILE` to systemd's private copy. With `refract local`, either key variable replaces the automatic key in the credential store.

## Where Refract finds its tools

Refract runs `tectonic` (compiling), `synctex` (source ↔ PDF jumps), `rg` (the assistant's search) and `git` (history), and, when it has one, `biber` (`biblatex` bibliographies). For each it looks, in this order, at:

1. its `REFRACT_<NAME>_BIN` variable;
2. the folder of bundled tools next to the program: `../libexec/refract/` relative to the `refract` executable on macOS and Linux, and the executable's own folder on Windows (symbolic links to the executable are resolved first);
3. the `PATH`.

It always runs the absolute path it found, and the startup log says what was found and where (`tool name=git path=… source=bundled|env|path`). The desktop packages ship private copies in the bundled folder:

```text
libexec/refract/
  tectonic  synctex  rg          (.exe on Windows)
  tex-seed/                      the TeX seed
  biber/
    tectonic-biber               a script that runs the Perl tree next to it (macOS and Linux)
    perl/                        a relocatable Perl with biber 2.17 and its modules
  git/
    bin/git                      macOS
    libexec/git-core/            Git's helpers
    share/git-core/templates/    optional: Git's init templates
```

For a Git found in `git/bin/`, Refract sets `GIT_EXEC_PATH` to `git/libexec/git-core`, `GIT_TEMPLATE_DIR` to the templates folder when there is one, and `GIT_CONFIG_NOSYSTEM=1`, so it never uses helpers or configuration from the system. On Windows `git/` is an unmodified [MinGit](https://github.com/git-for-windows/git/releases) tree: Refract runs `git\cmd\git.exe` and sets only `GIT_CONFIG_NOSYSTEM=1`. A Git from `REFRACT_GIT_BIN` or the `PATH` runs as it is.

**Trust.** Whoever can replace a bundled program runs code as the user running Refract. On macOS and Linux Refract therefore ignores the bundled folder, or any single bundled tool, when it or any folder up to `libexec/` is writable by group or others, or owned by neither the current user nor root, and logs why once (it then falls back to the `PATH`). On Windows Refract can't check the folder's permissions: install it where only you or administrators can write, such as a folder in your user profile or under `Program Files`.

**A missing tool doesn't stop Refract:** it logs what won't work and the web app shows one notice. Without `git`, creating projects and history are unavailable; without `tectonic`, compiling; without `synctex`, jumping between source and PDF; without `rg`, the assistant's project search.

### biber

The TeX bundle Refract pins has biblatex 3.17, which needs biber 2.17 exactly (newer biber versions refuse its files), and Tectonic runs a program named `tectonic-biber` from its `PATH`. So Refract looks only for a `tectonic-biber` (`REFRACT_BIBER_BIN`, then `biber/tectonic-biber` in the bundled folder, then the `PATH`) and never uses a plain `biber`. Its folder, and only that folder, goes first on Tectonic's `PATH`. Without biber the startup log warns, and a document that loads `biblatex` without `backend=bibtex` gets a warning saying so. The bundled biber has no https support: it can't fetch a remote `.bib` file. To build one, see [Development](development.md#prerequisites).

## Command line

```text
refract                         run the server (configured with REFRACT_* variables)
refract local                   run Refract on this computer with no configuration: data in your
                                user folder, no sign-in, loopback only (--port, --no-browser)
refract login                   sign in with ChatGPT on this computer and write a credential
                                file to upload in Settings → Assistant (refract login -h)
refract users add <email>       create a confirmed account or reset its password (REFRACT_AUTH=builtin)
refract users rename <a> <b>    change an account's email, keeping its data
refract users signout <email>   end all of an account's sessions
refract users unlock <email>    clear an account's failed sign-ins and email limit (--all: every account and address)
refract users remove <email>    delete an account and everything it owns, trash included (asks for --yes)
refract users admin <email>     grant administrator access to a confirmed account
refract users report <email> [since]   show model usage and project disk space as JSON
refract users export <email> <file>    write a ZIP of an account's projects, history, chats and settings
refract users list              list accounts
refract version                 print the version
```

`refract users` works on the server's database: run it with the same `REFRACT_DATA_DIR` and key as the server (`REFRACT_SECRET_KEY` or `REFRACT_SECRET_KEY_FILE`). Inside the container, `docker exec refract refract users …` already has both.

For programs that embed Refract, `refract local --status` and `refract local --embedded` are described in [Embedding Refract](embedding.md).
