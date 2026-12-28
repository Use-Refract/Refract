# Troubleshooting

Common problems and how to fix them. If yours isn't here, [open an issue](https://github.com/Use-Refract/Refract/issues) with what you did, what you expected and what happened; for compile problems, attach the smallest `.tex` that shows it.

## Starting Refract

**macOS says the app or `refract` can't be opened.**
The Mac app is signed and notarized, so download it again from the [latest release](https://github.com/Use-Refract/Refract/releases/latest). For a `refract` command downloaded by hand (not through Homebrew), run `xattr -d com.apple.quarantine refract` once.

**Windows warns about `Refract.cmd`.**
Windows marks files that come from the internet. Choose **More info → Run anyway**.

**"Refract is already running at …"**
Another Refract uses the same data folder: it opened that one in your browser. To start a second one, give it another data folder with `REFRACT_DATA_DIR`.

**`mkdir /data: read-only file system` (or permission denied).**
You started the server (`refract`) instead of `refract local`. Use `refract local` on your computer, or set `REFRACT_DATA_DIR` to a folder you can write.

**`REFRACT_SECRET_KEY must be 32 bytes, base64-encoded`.**
Generate one with `openssl rand -base64 32`. Commands like `refract users` need the same key as the server.

**`REFRACT_AUTH=cloudflare needs REFRACT_CF_TEAM_DOMAIN…`**
The server didn't get a sign-in mode, and `cloudflare` is the default. Set `REFRACT_AUTH=builtin` to use Refract's own sign-in ([Choose how people sign in](self-hosting.md#choose-how-people-sign-in)).

**`REFRACT_AUTH=none listens on …, which other computers can reach`.**
Without sign-in, Refract only starts on a loopback address or with allowed hosts named. Set `REFRACT_ADDR=127.0.0.1:8080`, or in Docker publish on `127.0.0.1:` only and add `-e REFRACT_ALLOWED_HOSTS=localhost`.

**The page says "Refract doesn't answer to the host name …".**
Add that name to `REFRACT_ALLOWED_HOSTS`, or set `REFRACT_PUBLIC_URL` to the address people open.

**`REFRACT_MODE was removed`.**
See [Upgrading from 0.2](self-hosting.md#upgrading-from-02).

## Compiling

**The first compile is slow, or fails offline.**
Tectonic downloads the LaTeX packages a document needs the first time. The Mac app, the Windows zip and the Linux packages include the most common ones ([Offline first PDF](install.md#offline-first-pdf)); others need an internet connection once. Docker and servers download them on first use.

**"Needs a download" while offline.**
The document uses a package that isn't cached yet. Compile again once you are connected; your text is kept.

**My Overleaf project doesn't compile.**
Refract compiles with XeLaTeX, Overleaf with pdfLaTeX by default. Refract ignores the usual pdfTeX-only lines (`\pdfoutput=1`, `\pdfminorversion=7`, `\input{glyphtounicode}`…) without changing your files. For the rest, open the project's checks: they point out other pdfTeX-only settings, packages that need shell escape and missing fonts, and say how to fix each.

**Citations stay "undefined" with `biblatex`, or a warning says biber isn't included.**
On Windows, and when building from source, there is no biber: use `\usepackage[backend=bibtex]{biblatex}`.

**A font isn't found.**
Add its `.ttf` or `.otf` files to the project ([Fonts](user-guide.md#fonts)).

**Compiling fails with `executable file not found` for `tectonic`, or the app says some tools are missing.**
Refract looks for its tools in `REFRACT_<NAME>_BIN`, then next to the program, then on the `PATH` ([Where Refract finds its tools](configuration.md#where-refract-finds-its-tools)). The startup log shows what it found. With the Mac app, the Windows zip or the `.deb`, reinstall; otherwise install the missing tool.

**Jumping between source and PDF does nothing.**
`synctex` is missing: same fix as above.

**"The server is busy".**
Other compiles are running. Try again in a moment; an administrator can raise `REFRACT_COMPILE_WORKERS` or `REFRACT_COMPILE_MAX_WAIT`.

## The assistant

**"No AI connected".**
Connect ChatGPT or add an API provider in **Settings → Assistant** ([Connect an AI](ai-models.md)).

**There's no "Sign in with ChatGPT" button.**
Refract is running on a server, not on your computer. Use `refract login` on your computer and upload the file ([Your ChatGPT plan](ai-models.md#your-chatgpt-plan)).

**My API keys and ChatGPT sign-in disappeared after a restore or move.**
They are encrypted with the secret key, which wasn't restored with the data (or the data folder moved). Add them again in Settings, or restore the key ([Back up the secret key](install.md#back-up-the-secret-key)). Projects and chats are not affected.

**The answer arrives all at once behind a proxy.**
The proxy buffers responses: turn buffering off ([Behind a reverse proxy](self-hosting.md#behind-a-reverse-proxy)).

**Ollama in Docker can't be reached.**
Inside a container, `localhost` is the container itself. Use `http://host.docker.internal:11434`.

## Servers

**The team profile refuses to start with `uid map` or `Operation not permitted`.**
The host blocks user namespaces: see [Compile sandbox](self-hosting.md#compile-sandbox).

**Changes are refused with `403` behind a proxy.**
The proxy rewrites the `Host` header. Pass it through, or set `REFRACT_PUBLIC_URL`.

**Someone is locked out after too many failed sign-ins.**
Wait 15 minutes, or run `refract users unlock <email>`.
