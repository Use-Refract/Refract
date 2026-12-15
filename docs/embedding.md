# Embedding Refract

For programs that run Refract as a child process and show it in a web view, such as the Mac app, and for packagers. People using Refract don't need this page.

## refract local --status

Starts nothing and prints one JSON line, for example:

```json
{"state":"running","url":"http://127.0.0.1:8080","pid":1234,"version":"v1.0.0","dataDir":"...","lockFile":"..."}
```

| `state` | Meaning | Exit code |
|---|---|---|
| `running` | An instance answers at `url`. | 0 |
| `starting` | The lock is held and `pid` recorded, but it doesn't listen yet: wait and ask again. | 2 |
| `stopped` | Nobody holds the lock (also for a data folder never started). | 1 |
| `unresponsive` | The lock is held but the recorded address doesn't answer; `url` may be missing. | 1 |
| `error` | The check failed: `{"state":"error","error":"..."}`. | 1 |

It waits a few seconds for an instance that is about to answer or stopping, and creates and changes nothing. Only loopback addresses are ever contacted, and redirects aren't followed.

## refract local --embedded

Never opens a browser, listens on a free port of `127.0.0.1` (`--port` or `REFRACT_ADDR` still choose one), and keeps standard output for exactly one JSON line; logs go to standard error. Run it with the same data folder as `refract local` to share projects, and with standard input connected to a pipe you keep open.

### Per-launch token

Make a random token (at least 16 characters of base64url or hex; 32 random bytes is right) and give it to the child:

- on an inherited file descriptor, `--token-fd N` (Unix only, 3 or more): write the token and close your end, since Refract reads until end of file. It waits at most 10 seconds, and stops waiting when standard input closes or on SIGTERM;
- or in `REFRACT_EMBED_TOKEN`.

Prefer the descriptor: processes of the same user can read a process's starting environment (`ps eww`, `/proc/<pid>/environ`) for as long as it runs. Refract reads the token once, removes the variable from its own environment (Tectonic and git never see it) and never logs or prints it. Without a token it refuses to start.

It then answers every request except `GET /healthz` with 401 unless the request carries the cookie `refract_embed` with that value. Set the cookie in the web view's cookie store before the first load: name `refract_embed`, host-only (no `Domain`), `Path=/`, `HttpOnly`, `SameSite=Strict`, for the host and port in the ready line's `url` (no `Secure`: the server speaks plain http on loopback). The token check sits inside the host check, so a request with another `Host` is still refused.

### Keep the cookie inside this launch

Browsers send a host-only cookie to every port of that host, so a web view holding the token would also hand it to any other service on `127.0.0.1` it requests.

- Keep the cookie in a store only your app's web views use (WKWebView's default store is per app; a new `WKWebsiteDataStore.nonPersistent()` per launch also works but forgets what the web app keeps in the browser, such as its settings).
- Set it as a session cookie (no `Expires` or `Max-Age`), and delete the previous launch's `refract_embed` cookie before setting the new one.
- Above all, let the web view load nothing outside the exact origin of the ready `url` (scheme, host and port): allow only that origin in the navigation delegate, open any other link in the system browser, and block every other request, subresources included (with WKWebView, a `WKContentRuleList` that blocks all URLs except that origin and `blob:`, `data:` and `about:`). Refract's own pages already restrict themselves (`Content-Security-Policy` with `'self'`), but project files it serves (an HTML or SVG file opened from the file tree) run under a `sandbox` policy that doesn't, so the web view's own limit is what keeps the token in.

### The line on standard output

One JSON object with a `state`:

- `{"state":"ready","url":"http://127.0.0.1:51234","pid":1234,"version":"v1.0.0","dataDir":"...","lockFile":"..."}`: the server answers. Exit code 0 after a graceful stop.
- `{"state":"running",...}` (the fields of `--status`): another `refract local` holds the data folder and answers at `url`; this process exits 0 and started nothing. Without `"embedded":true` it was started from a terminal and needs no token, so load its `url` as it is. With `"embedded":true` it belongs to another app launch whose token you don't know: show an error. A terminal `refract local` that finds an embedded instance says it runs in the desktop app and doesn't open the browser.
- `{"state":"unresponsive",...}`: the lock is held but nothing answers. Exit code 1; wait and start again, or tell the person which `pid` to stop. Nothing is deleted.
- `{"state":"error","error":"..."}`: starting failed (no or bad token, no data folder, unreadable key, a bad flag, or a server that doesn't answer `/healthz` within 30 seconds). The message says what to fix. Exit code 1.

After a `ready` line nothing more is printed on standard output. A crash without a line (exit code 2) counts as `error`: show the end of standard error.

### Stopping

1. Save what is still in the editor: the server can't see text typed in the last moment. Call `window.refractFlush()` in the web view and wait for its promise (with WKWebView, `callAsyncJavaScript("return await window.refractFlush?.() ?? true", …)`; `evaluateJavaScript` doesn't wait for promises). It resolves within about 5 seconds to `true` when everything is saved, or `false` when some text couldn't be: then ask the person before quitting.
2. Close the child's standard input (or send SIGTERM).

Refract stops accepting connections, lets requests in flight finish (up to 10 seconds, then closes what is still open, such as assistant streams, and gives their handlers 5 seconds to record the outcome), waits for running auto-pushes and trash cleanup, releases the lock and exits. The whole stop is bounded at about 25 seconds: allow 30 before killing it. Saves and commits are written before the request that made them answers, so a completed request is never lost.

### Recovering

If the child is killed (even with `kill -9`), project files and the database stay as they were, the operating system releases the lock, and starting again just works; a running assistant turn is marked as interrupted. A child that exits before the `ready` line leaves an `error`, `unresponsive` or `running` line; one that exits after it has no line, so show the last lines of its log and offer Restart.

## Locking

`refract local` holds an exclusive lock on `local.lock` in the data folder and records its `pid` and `version` there as soon as it takes the lock, and its `url` once it listens; an embedded instance also records `"embedded":true`. The file is never opened through a symbolic link. Server-mode `refract` doesn't take the lock. See [Install → One instance per data folder](install.md#advanced-one-instance-per-data-folder).
