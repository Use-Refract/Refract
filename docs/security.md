# Security

How Refract protects accounts, data and the server it runs on. To report a vulnerability, use the repository's **Security** tab (*Report a vulnerability*), not a public issue.

## What stays where

- **Your files** are plain folders and git repositories in Refract's data folder. Nothing is sent to a Refract service: there is none.
- **Your AI provider** receives the parts of your project the assistant reads to answer you, under your own account and that provider's terms.
- **Paper searches** go to [OpenAlex](https://openalex.org) and [arXiv](https://arxiv.org); citation metadata comes from doi.org and arXiv.
- **Fonts:** compiling a document that names a font found neither in the project nor in the TeX bundle downloads it from Google Fonts, sending only the family name (`REFRACT_FONT_DOWNLOADS=0` turns that off).
- **Updates:** the Mac app checks this repository's GitHub releases for updates, when you allow it.
- **LaTeX packages** are downloaded from Tectonic's bundle server the first time a document needs them, unless they are already in the cache.

## Sign-in

- Cloudflare Access tokens are verified on every request.
- Passwords are hashed with PBKDF2-SHA256 (600,000 iterations). Repeated failures for an account, or from one address, are refused for 15 minutes; the counts survive restarts.
- Sessions are random tokens stored only as hashes, in `HttpOnly`, `SameSite=Lax` cookies (named `__Host-refract_session` over https). A session ends 30 days after signing in, or after 7 days without use. Settings → Account lists where you're signed in and signs out one device or all the others. Changing the password signs out every other device.
- Confirmation and reset links are random, expire, work once and are stored only as hashes. Setting a password by any means cancels reset links. Sign-up and reset answer the same for addresses with and without an account, email goes out after the answer, and emails are limited per address and per network address.

## Requests and the browser

- Every API call must carry a custom header that browsers can't add cross-site, which blocks cross-site request forgery.
- Refract answers only to the host names it expects (`localhost` and the loopback addresses, the host of `REFRACT_PUBLIC_URL` and `REFRACT_ALLOWED_HOSTS`) and refuses others with `421`, so a website can't use DNS rebinding to reach a Refract running on your computer. The exception is a server that listens on an address other computers can reach with neither setting: it accepts any name and warns in the log, and with `REFRACT_AUTH=none` it refuses to start.
- Changes (anything but `GET`, `HEAD` and `OPTIONS`) must carry no `Origin` or exactly one from an allowed host; others get `403`.
- The host check doesn't limit who can connect: the listen address, a firewall and sign-in do that.
- A strict Content-Security-Policy lets the app run only its own scripts and connect only to its own server. Refract can't be embedded in other sites, and over https it sends `Strict-Transport-Security`.

## Data at rest and between accounts

- ChatGPT credentials, API keys and git tokens are encrypted with AES-GCM under `REFRACT_SECRET_KEY`, each bound to its owner. They are never sent back to the browser.
- Projects, chats and connections are checked against their owner on every access.

## Compiling

Tectonic runs with shell escape disabled (`--untrusted`) and a time limit. Imports are size-limited and can't write outside the project.

That still leaves one thing a document can do: read files the server's user can read, with `\input`. On a personal installation that only exposes your own files to your own documents. On a shared server, use `REFRACT_PROFILE=team`, which runs every compile in a [sandbox](self-hosting.md#compile-sandbox) with no network, no access to other projects or the database, and limits on memory, processes and CPU. Without it, Refract warns at startup when several accounts compile without isolation.

## Outbound requests

User-supplied AI provider URLs and git remotes can't reach link-local addresses such as cloud metadata services, in any mode. With `REFRACT_OUTBOUND=public`, they can't reach the server's own network either: loopback, private, shared (CGNAT) and reserved addresses are refused, checked on every connection (so DNS answers and redirects are covered), and git connects only to the addresses it checked. A host firewall that limits outbound traffic is still a good second layer.

## Running without sign-in

`REFRACT_AUTH=none` (and `refract local`, and the desktop apps) means anyone who can reach the port can use Refract as you. Refract therefore only allows it on a loopback address, or when you list the host names you open it at (for a container published on `127.0.0.1` only). Never expose it on a network.

## Release images

Each architecture's Docker image is scanned before it gets a public tag, and a Critical finding stops the release. See [Development → Release image scanning](development.md#release-image-scanning).
