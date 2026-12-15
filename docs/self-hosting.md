# Self-hosting Refract

Run Refract on a server so that you, your lab, your class or your team can use it from any browser. If you only want it on your own computer, [Install Refract on your computer](install.md) is simpler.

- [Before you start](#before-you-start)
- [Quick setup with Docker Compose](#quick-setup-with-docker-compose)
- [Run it with docker run](#run-it-with-docker-run)
- [Choose how people sign in](#choose-how-people-sign-in)
- [Manage accounts](#manage-accounts)
- [Let people sign up](#let-people-sign-up)
- [Sign in with OpenID Connect](#sign-in-with-openid-connect)
- [Behind a reverse proxy](#behind-a-reverse-proxy)
- [Run it for a team](#run-it-for-a-team)
- [Run it without Docker](#run-it-without-docker)
- [Compile sandbox](#compile-sandbox)
- [Connect GitHub](#connect-github)
- [Data, backups and upgrades](#data-backups-and-upgrades)

## Before you start

You need:

- **A Linux server** (amd64 or arm64) with [Docker](https://docs.docker.com/engine/install/) and its Compose plugin.
- **A domain name** pointing at the server, such as `refract.example.com`, for https.
- **A decision about who you trust.** By default every compile runs with the server's own permissions: a LaTeX document can read any file the server can, including other accounts' projects and the database. That is fine for yourself, or for people who would trust each other with all of that. If the people signing in don't, use the [team profile](#run-it-for-a-team).

Everything below uses the image `ghcr.io/use-refract/refract`, published for amd64 and arm64. Each release is tagged as `latest`, as `1.0` (the newest 1.0.x, which only gets fixes) and as its exact version, such as `1.0.0`. Use `1.0` to get fixes without surprises.

## Quick setup with Docker Compose

This sets up Refract with its own sign-in page, behind [Caddy](https://caddyserver.com), which gets and renews the https certificate for you.

1. On the server, make a folder for Refract and go into it:

   ```sh
   mkdir refract && cd refract
   ```

2. Create a file named `.env` with your domain and a new secret key:

   ```sh
   echo "REFRACT_DOMAIN=refract.example.com" > .env
   echo "REFRACT_SECRET_KEY=$(openssl rand -base64 32)" >> .env
   chmod 600 .env
   ```

   The secret key encrypts the API keys, ChatGPT sign-ins and git tokens people save. **Keep a copy of `.env` with your backups**: without the same key, those can't be read back.

3. Create a file named `compose.yaml`:

   ```yaml
   services:
     refract:
       image: ghcr.io/use-refract/refract:1.0
       restart: unless-stopped
       stop_grace_period: 30s
       environment:
         REFRACT_SECRET_KEY: ${REFRACT_SECRET_KEY}
         REFRACT_AUTH: builtin
         REFRACT_PUBLIC_URL: https://${REFRACT_DOMAIN}
       volumes:
         - refract-data:/data

     caddy:
       image: caddy:2
       restart: unless-stopped
       command: caddy reverse-proxy --from ${REFRACT_DOMAIN} --to refract:8080
       ports:
         - "80:80"
         - "443:443"
       volumes:
         - caddy-data:/data

   volumes:
     refract-data:
     caddy-data:
   ```

4. Start it:

   ```sh
   docker compose up -d
   ```

5. Create your account. The command prints a password; change it later in **Settings → Account**:

   ```sh
   docker compose exec refract refract users add you@example.com
   ```

   The first account becomes an administrator.

6. Open `https://refract.example.com` and sign in.

To add more people, run step 5 with their email and send them their password, or [let them sign up](#let-people-sign-up). If something doesn't work, `docker compose logs refract` says why.

## Run it with docker run

If you already have a reverse proxy, run only Refract:

```sh
openssl rand -base64 32 > refract.key && chmod 600 refract.key   # once: keep it with your backups
docker run -d --name refract --restart unless-stopped --stop-timeout 30 \
  -p 127.0.0.1:8080:8080 -v refract-data:/data \
  -e REFRACT_SECRET_KEY="$(cat refract.key)" \
  -e REFRACT_AUTH=builtin \
  -e REFRACT_PUBLIC_URL=https://refract.example.com \
  ghcr.io/use-refract/refract:1.0
```

Then create an account with `docker exec refract refract users add you@example.com` and point your proxy at `127.0.0.1:8080` ([Behind a reverse proxy](#behind-a-reverse-proxy)).

- Inside the container Refract listens on port 8080 on every interface and keeps everything under `/data`. `-p 127.0.0.1:8080:8080` publishes it on the host's loopback only, for a proxy on the same machine. Other containers on a shared Docker network can still reach port 8080 directly.
- `REFRACT_PUBLIC_URL` is the address people open. Refract refuses requests for other host names; add LAN names or IP addresses with `REFRACT_ALLOWED_HOSTS`.
- For Docker secrets or systemd credentials, set `REFRACT_SECRET_KEY_FILE` to the key file's path instead (see [Read secrets from files](configuration.md#read-secrets-from-files)).
- `--stop-timeout 30` lets Refract finish requests, auto-pushes and assistant turns when it stops; Docker's default kills it after 10 seconds.

To build the image yourself, run `docker build -t refract .` in this repository, or `make docker`, which also tests it for both architectures.

**If the key changes**, stored ChatGPT credentials, API keys and git tokens can't be read back: they show as not connected (Settings says so for API providers), the log names each one once, and people connect again, which replaces them. Projects and chats are not affected.

## Choose how people sign in

Refract refuses to start until it knows how people get in. Set `REFRACT_AUTH`:

| `REFRACT_AUTH` | Who gets in | Use it when |
|---|---|---|
| `builtin` | Accounts you create (or, if you turn it on, people who sign up), with a password and optionally an OpenID Connect provider such as Google or Microsoft. `password` still works as the old name. | Most deployments. Serve it over https. |
| `cloudflare` (the default) | Whoever your [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/applications/) policy allows. Refract verifies Access's token itself, so reaching the server directly doesn't bypass it. | Refract is behind a Cloudflare Tunnel or proxy. |
| `none` | Anyone who can reach the port, as a single local user. | Only on your own machine. Refract refuses to start with it on an address other computers can reach, unless you list allowed hosts. |

**Cloudflare Access:** set `REFRACT_CF_TEAM_DOMAIN` (e.g. `yourteam.cloudflareaccess.com`) and `REFRACT_CF_AUD` (the application's AUD tag). Each email Access lets in gets its own account on its first visit. Keep `REFRACT_COMPILE_MAX_WAIT` plus `REFRACT_COMPILE_TIMEOUT` under 95 seconds (for example 20 and 60) so Cloudflare doesn't cut long compiles; Refract warns at startup otherwise.

### Moving from no sign-in to a sign-in mode

Data created without sign-in belongs to an account called `local`. Give it your email before switching, so your projects and connections stay yours:

```sh
docker exec refract refract users rename local you@example.com
docker exec refract refract users add you@example.com   # prints your password
```

Then restart with the new `REFRACT_AUTH`. With Cloudflare Access, the rename alone is enough.

## Manage accounts

From the server (with Docker Compose, write `docker compose exec refract refract users …`):

```sh
docker exec refract refract users add ana@example.com      # create an account, or reset its password; prints it
docker exec refract refract users list                     # list accounts
docker exec refract refract users signout ana@example.com  # end all of their sessions (a lost laptop)
docker exec refract refract users unlock ana@example.com   # lift the 15-minute lock after failed sign-ins
docker exec refract refract users remove ana@example.com   # show what would be deleted; add --yes to delete
docker exec refract refract users admin ana@example.com    # make a confirmed account an administrator
```

Accounts you add this way count as confirmed: you vouch for the address. Running `users add` again for the same email resets the password and signs that person out everywhere. With Cloudflare Access, also remove a deleted person from your Access policy, or they get a new, empty account on their next visit.

**Account administration.** Administrators can open **Account administration** from the account menu to create accounts, issue new passwords, change email addresses, end sessions, clear lockouts and delete accounts. Selecting an account shows its token usage this month and its disk space per project (history and trash included). Changes are logged on the server.

- Deleting a member account asks for confirmation. Resetting a password, changing an email or deleting an administrator asks for your own Refract password (or, without one, a sign-in in the last 10 minutes).
- Changing an email address ends that account's sessions and invalidates its pending links.
- Refract always keeps at least one administrator.
- On a new installation, the first account created (by the CLI or a trusted sign-in) becomes an administrator. An open sign-up never grants the role. After upgrading an older installation, grant it with `refract users admin <email>`.
- With Cloudflare Access, manage access and sessions in Cloudflare. Without sign-in there is no administration page.

**Reports and exports.** `refract users report <email> [since]` prints the usage and disk space report as JSON (`since` is a Unix timestamp; by default all recorded usage). `refract users export <email> <file>` writes the same ZIP as **Settings → Account → Export my data**: current project files, a `history.bundle` per project (`git clone history.bundle <folder>` opens it), chats, settings and token totals, without passwords, sessions or credentials. Stop the server before exporting so files and history are consistent; the destination file must not exist.

`refract users` works on the server's database: run it with the same `REFRACT_DATA_DIR` and key as the server. Inside the container, `docker exec` already has both.

## Let people sign up

By default nobody can create an account: you add them. With `REFRACT_AUTH=builtin` and a mail server, Refract can also let people sign up, confirm their address and reset a forgotten password themselves.

```sh
-e REFRACT_PUBLIC_URL=https://refract.example.com \
-e REFRACT_SMTP_URL=smtp://user:password@smtp.example.com:587 \
-e REFRACT_MAIL_FROM='Refract <no-reply@refract.example.com>' \
-e REFRACT_SIGNUP=open
```

- **Mail:** set `REFRACT_SMTP_URL`, `REFRACT_MAIL_FROM` and `REFRACT_PUBLIC_URL` (the base of the links in the emails). The server must offer STARTTLS on port 587; Refract refuses to send mail or credentials in clear, except to `localhost`, `127.0.0.1` and `::1`. URL-encode special characters in the password.
- **Emails sent:** a confirmation link (valid 24 hours), a reset link (1 hour) and a note when an account is deleted, in English or Spanish. Each link works once and only its hash is stored. The token sits after `#` in the link, so it doesn't reach server logs, and mail scanners that open links can't use it up: the page asks for a button press.
- **Unconfirmed accounts** can sign in but can't create or import projects until they confirm. Confirming asks for the account's password unless the browser is already signed in to it.
- **No guessing which addresses have accounts:** signing up or asking for a reset answers the same either way. Signing up with an address that already has an account sends it a reset link instead. At most 3 emails per address and 20 per network address go out every 15 minutes; `refract users unlock <email>` clears an address's count.
- **Deleting an account** (Settings → Account) asks for the password, then deletes everything the account owns.
- `REFRACT_SIGNUP` is `open` or `closed` (the default) and only applies with `REFRACT_AUTH=builtin` once mail works. Accounts created through OpenID Connect follow `REFRACT_OIDC_ALLOWED` instead.
- **To try it**, run [Mailpit](https://mailpit.axllent.org/) (`docker run -p 127.0.0.1:1025:1025 -p 127.0.0.1:8025:8025 axllent/mailpit`), set `REFRACT_SMTP_URL=smtp://127.0.0.1:1025`, and read the emails at <http://127.0.0.1:8025>.

## Sign in with OpenID Connect

With `REFRACT_AUTH=builtin`, an OpenID Connect provider (Google, Microsoft Entra, Keycloak, Authentik, Authelia…) adds a **Continue with …** button next to the password form.

1. Register Refract with your provider as a web application. The redirect URI is `https://<your Refract address>/api/auth/oidc/callback`.
2. Set `REFRACT_PUBLIC_URL`, `REFRACT_OIDC_ISSUER`, `REFRACT_OIDC_CLIENT_ID`, `REFRACT_OIDC_CLIENT_SECRET`, and optionally `REFRACT_OIDC_NAME` for the button's label.
3. Decide who may sign in. By default, only emails that already have an account. To let people create their account by signing in, list their emails or domains in `REFRACT_OIDC_ALLOWED`, e.g. `@lab.example.org,guest@example.com`.

Details:

- A provider that reports the email as not verified (`email_verified` false) is refused.
- A provider that leaves the claim out (some Microsoft Entra setups) can't sign in to an account that has a password, because Refract can't tell the owner from someone who registered the address; it can still sign in to accounts without a password.
- If the account came from a sign-up nobody confirmed and the provider reports the email as verified, the provider wins: everything the sign-up attached is removed (password, sessions, keys and connections, usage, projects) and the address is confirmed.
- The sign-in uses the authorization code flow with PKCE, and the ID token is checked against the provider's keys.

## Behind a reverse proxy

Put Refract behind a proxy that terminates https. It must:

- **Send `X-Forwarded-Proto` and `X-Forwarded-For`.** Refract marks its session cookie `Secure` over https and limits sign-in attempts per client address. It trusts `X-Forwarded-For` only from the same machine or a private network.
- **Keep the `Host` header**, or set `REFRACT_PUBLIC_URL`. Refract checks the host name of every request and the `Origin` of every change; if your proxy rewrites `Host` to `127.0.0.1:8080` and `REFRACT_PUBLIC_URL` isn't set, changes are refused with `403`.
- **Not buffer responses.** The assistant streams its answer; a buffering proxy holds it back until the end.

[Caddy](https://caddyserver.com) does all of this by default:

```caddy
refract.example.com {
    reverse_proxy 127.0.0.1:8080
}
```

With nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_buffering off;          # stream the assistant's answers
    proxy_read_timeout 15m;       # long assistant turns
    client_max_body_size 200m;    # project imports
}
```

## Run it for a team

`REFRACT_PROFILE=team` is for people who must not read each other's files: a lab, a class, a department. It:

- requires sign-in (`REFRACT_AUTH=builtin` or `cloudflare`);
- runs every compile, the editor's and the assistant's, in the [compile sandbox](#compile-sandbox);
- refuses to start, saying what is missing, without sign-in, with `REFRACT_SANDBOX=none`, or when the sandbox can't compile its self-test document.

It runs on Linux hosts (amd64 and arm64) with Docker, or directly with the [systemd unit](../packaging/server/refract.service). The sandbox has no network, so Tectonic needs the whole TeX bundle on disk (about 3 GB, prepared once):

```sh
# 1. The offline TeX bundle, in its own volume (downloads 2.7 GB).
docker run --rm -v refract-tex:/opt/refract/tex --entrypoint refract-prepare-bundle \
  ghcr.io/use-refract/refract:1.0 /opt/refract/tex

# 2. Refract, with the bundle read-only and the options bubblewrap needs.
docker run -d --name refract --restart unless-stopped --stop-timeout 30 \
  -p 127.0.0.1:8080:8080 -v refract-data:/data -v refract-tex:/opt/refract/tex:ro \
  --security-opt seccomp=unconfined --security-opt apparmor=unconfined --security-opt systempaths=unconfined \
  -e REFRACT_SECRET_KEY="$(cat refract.key)" \
  -e REFRACT_PROFILE=team -e REFRACT_AUTH=builtin \
  -e REFRACT_PUBLIC_URL=https://refract.example.com \
  -e REFRACT_TECTONIC_BUNDLE=/opt/refract/tex/bundle -e TECTONIC_CACHE_DIR=/opt/refract/tex/cache \
  ghcr.io/use-refract/refract:1.0
```

Then create the accounts, put it [behind a reverse proxy](#behind-a-reverse-proxy) and [back it up](#data-backups-and-upgrades) with the key. When you upgrade to an image with another Tectonic or bundle, prepare a new volume.

**Why the three `--security-opt`:** bubblewrap builds each compile's sandbox from Linux user namespaces, which Docker's default seccomp and AppArmor profiles block, and mounts its own `/proc`, which Docker's masked paths (`systempaths`) prevent. They loosen the container's own confinement, not the sandbox's: each compile still sees only its project, the bundle and a read-only system, with no network, and Refract itself runs as an unprivileged user (uid 10001). If your host restricts user namespaces (Ubuntu 24.04 and later), see [Compile sandbox](#compile-sandbox).

For a team on a shared network, also consider `REFRACT_OUTBOUND=public`: AI providers and git remotes may then only reach public https addresses, never the server's own network ([configuration](configuration.md)).

`scripts/smoke-team.sh <image>` checks a deployment like this end to end: the refusals, a compile, and that one account's document can't see the database or another account's project.

## Run it without Docker

The `refract` executable is the whole server. These steps set up a team server on Debian or Ubuntu with systemd and the team profile's isolation. Run them as root, from a clone of this repository at the release's tag (for the scripts):

```sh
# 1. Refract and the tools it runs.
apt install ./refract_1.0.0_amd64.deb git ripgrep bubblewrap curl build-essential zlib1g-dev
scripts/install-tex-tools.sh /usr/local/bin          # Tectonic and SyncTeX, at the image's versions

# 2. Its user, the offline TeX bundle (2.7 GB download) and the secret key.
useradd --system --home-dir /var/lib/refract --shell /usr/sbin/nologin refract
packaging/server/prepare-bundle.sh /opt/refract/tex
mkdir -p /etc/refract && openssl rand -base64 32 > /etc/refract/refract.key && chmod 600 /etc/refract/refract.key

# 3. The service: set REFRACT_PUBLIC_URL in the unit first.
cp packaging/server/refract.service /etc/systemd/system/ && systemctl daemon-reload
systemctl enable --now refract && journalctl -u refract -n 20

# 4. Accounts, with the server's key and data folder (the key stays out of the command line).
sh -c 'REFRACT_SECRET_KEY="$(cat /etc/refract/refract.key)" REFRACT_DATA_DIR=/var/lib/refract exec runuser -u refract -- refract users add you@example.com'
```

Then put it [behind a reverse proxy](#behind-a-reverse-proxy): the unit listens on `127.0.0.1:8080` only. It keeps the data in `/var/lib/refract` and gives the key to the service through systemd credentials (`LoadCredential=`), so it never appears in the unit or a process listing. If Refract refuses to start, the journal says why.

For a single person on their own server the sandbox is optional: remove the `REFRACT_PROFILE`, `REFRACT_TECTONIC_BUNDLE` and `TECTONIC_CACHE_DIR` lines from the unit and skip the bundle (Tectonic then downloads packages as it needs them).

## Compile sandbox

Without the sandbox, Tectonic runs as the same user as the server, so a document could `\input` any file that user can read: the database, other accounts' projects, the server's environment. With `REFRACT_SANDBOX=bwrap` (Linux, [bubblewrap](https://github.com/containers/bubblewrap)), every compile runs with:

- no network;
- a read-only view of the system and the TeX bundle, and only the project being built (only `.refract/build` is writable);
- limits of CPU time (the compile timeout plus 5 seconds), 1 GiB of memory, 64 processes and 200 MiB per file.

`REFRACT_PROFILE=team` turns it on and requires it. Because the sandbox has no network, Tectonic needs the whole TeX bundle as a local folder:

```sh
sudo apt install bubblewrap                            # util-linux's prlimit is already on Ubuntu
packaging/server/prepare-bundle.sh /opt/refract/tex   # downloads 2.7 GB, needs 3 GB; tectonic on the PATH
```

then set `REFRACT_SANDBOX=bwrap`, `REFRACT_TECTONIC_BUNDLE=/opt/refract/tex/bundle` and `TECTONIC_CACHE_DIR=/opt/refract/tex/cache`. Run the script again when Tectonic or the bundle changes.

Requirements: bubblewrap 0.5 or later, Linux 5.14 or later for the process limit, and a `bwrap` that is not setuid (Refract refuses a setuid one). Fontconfig's configuration (`/etc/fonts`) and the loader cache (`/etc/ld.so.cache`) are mounted read-only; nothing else of `/etc` is. A project whose `.refract` or `.refract/build` is a symbolic link is not compiled. The systemd unit leaves out `RestrictNamespaces=`, `PrivateUsers=`, `ProtectKernelTunables=`, `ProtectProc=` and `ProcSubset=` because bubblewrap needs user namespaces and its own `/proc`.

With `REFRACT_BIBER_BIN` set, the sandbox mounts only that executable, read-only, as `/run/refract-biber/tectonic-biber`; it must be self-contained or rely only on what the sandbox mounts, such as `/usr`. A bundled biber's own folder is mounted whole. The Docker image carries biber 2.17 in `/usr/local/libexec/refract/biber/`.

At startup Refract compiles a one-line document in the sandbox and refuses to start if that fails, printing Tectonic's last lines. Common causes:

- **`bwrap: setting up uid map: Permission denied`, or `Operation not permitted`.** The host blocks unprivileged user namespaces. Ubuntu 24.04 and later do so through AppArmor (`kernel.apparmor_restrict_unprivileged_userns=1`) for programs without a profile. Recent releases install a `bwrap-userns-restrict` profile with the `bubblewrap` package, and then nothing is needed. Otherwise give `bwrap` a profile that allows `userns`, for example in `/etc/apparmor.d/bwrap-refract`, then run `sudo apparmor_parser -r /etc/apparmor.d/bwrap-refract`:

  ```text
  abi <abi/4.0>,
  include <tunables/global>
  profile bwrap-refract /usr/bin/bwrap flags=(unconfined) {
    userns,
  }
  ```

  Setting `kernel.apparmor_restrict_unprivileged_userns=0` also works, but lifts the restriction for every program.
- **`Permission denied` reading the bundle.** The bundle's files must be readable by the server's user: `prepare-bundle.sh` sets them to `0444`.
- **A format file error, or `Read-only file system` under the cache.** The cache has no format file for this Tectonic and bundle: run `prepare-bundle.sh` again with the Tectonic the server uses.

### The compile queue

Whether or not the sandbox is on, compiles go through a queue: `REFRACT_COMPILE_WORKERS` at once, one per account. A compile that waits longer than `REFRACT_COMPILE_MAX_WAIT` seconds is answered "the server is busy" (or "another of your compiles is still running"). A newer compile replaces a waiting one of the same project. `REFRACT_COMPILE_MAX_WAIT=0` waits without limit. With `REFRACT_AUTH=none` everyone is the same account, so projects compile one after another.

## Connect GitHub

Without any setup, every project can push to and pull from an https git remote with a personal access token. To let people pick or create GitHub repositories from Refract, the server needs its own GitHub OAuth App:

1. Create a [GitHub OAuth App](https://github.com/settings/developers) and check **Enable Device Flow**. The callback URL is not used, and no client secret is needed.
2. Set `REFRACT_GITHUB_CLIENT_ID` to its client ID.
3. Each person connects their account in **Settings → Integrations**.

(On a personal computer, `refract local` and the Mac app use Refract's own OAuth App, so this works without setup.)

## Using ChatGPT on a server

ChatGPT only accepts its sign-in from the computer the person is sitting at, so on a server each person signs in on their own computer and uploads the result:

1. Install the `refract` command on your computer ([Install](install.md#the-refract-command)).
2. Run `refract login` and choose **Continue with ChatGPT** in the browser that opens.
3. Upload the credential file it writes in **Settings → Assistant** on the server.

To restrict a server to one ChatGPT account, set `REFRACT_ALLOWED_SUBJECT` to the subject `refract login` prints. More in [AI models](ai-models.md).

## Data, backups and upgrades

Everything lives in the `/data` volume (`REFRACT_DATA_DIR`):

| Path | Contents |
|---|---|
| `refract.db` | Users, sessions, projects, chats and settings (SQLite). Credentials in it are encrypted with the secret key. |
| `refract.db.pre-upgrade` | A copy of the database as it was when the last upgrade started. Safe to delete once the new version works. |
| `projects/` | One git repository per project, including those in the trash. |
| `font-cache/` | Fonts downloaded from Google Fonts. Safe to delete. |
| `tectonic-cache/` | LaTeX packages Tectonic has downloaded. Safe to delete. |
| `tmp/` | Uploads and exports in progress. |

### Backing up

Stop the container, copy the volume, and keep the secret key (your `.env` or `refract.key`) with the copy. For example, with Docker Compose:

```sh
docker compose stop refract
docker run --rm -v refract_refract-data:/data -v "$PWD":/backup alpine tar czf /backup/refract-data.tgz -C /data .
docker compose start refract
```

(Compose prefixes the volume with the folder's name: `docker volume ls` shows it.)

### Updating

Pull the new image and start a new container on the same volume. Database changes are applied automatically at startup.

```sh
docker compose pull && docker compose up -d          # Docker Compose
docker pull ghcr.io/use-refract/refract:1.0          # docker run: then remove and start the container again
```

If an upgrade fails, the database is left as it was (the migrations are one transaction) and Refract refuses to start, naming `refract.db.pre-upgrade`.

### Going back to an older version

1. Stop everything that uses the database: the container and any `refract users …` command.
2. Move `refract.db` aside, together with `refract.db-wal` and `refract.db-shm` if they exist (left in place, SQLite would replay them over the restored copy).
3. Copy `refract.db.pre-upgrade` to `refract.db` (changes made since the upgrade are lost) and start the older version.

An older Refract refuses to open a database a newer one has upgraded.

### Upgrading from 0.2

- The image moved from `ghcr.io/ponytojas/refract` to `ghcr.io/use-refract/refract`. Older versions stay where they were.
- `REFRACT_MODE` was removed, and Refract refuses to start while it has a value. If you used `REFRACT_MODE=selfhost`, remove it. If you used `REFRACT_MODE=saas`, first set `REFRACT_PROFILE=team` ([Run it for a team](#run-it-for-a-team)) and `REFRACT_OUTBOUND=public`, keep `REFRACT_PUBLIC_URL` on your https address, keep `REFRACT_SIGNUP=closed` if you add accounts yourself, and set a finite compile wait (behind Cloudflare, `REFRACT_COMPILE_MAX_WAIT=20` and `REFRACT_COMPILE_TIMEOUT=60`). Then remove the variable and restart.
- The ChatGPT plan option is now available alongside API providers in every deployment.
- Existing installations have no administrator: grant the role with `refract users admin <email>`.
