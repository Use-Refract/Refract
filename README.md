<p align="center"><img src="assets/logo.svg" width="88" alt=""></p>

<h1 align="center">Refract</h1>

<p align="center">
<b>Write LaTeX with an AI assistant that shows you every change before it makes it.</b><br>
The editor and the PDF side by side, real citations, and every version saved.<br>
On your own computer or your own server. Free and open source.
</p>

<p align="center">
<a href="https://github.com/Use-Refract/Refract/releases/latest"><img src="https://img.shields.io/github/v/release/Use-Refract/Refract" alt="Latest release"></a>
<a href="https://github.com/Use-Refract/Refract/pkgs/container/refract"><img src="https://img.shields.io/badge/docker-ghcr.io%2Fuse--refract%2Frefract-2496ED?logo=docker&logoColor=white" alt="Docker image"></a>
<a href="https://github.com/Use-Refract/Refract/actions/workflows/ci.yml"><img src="https://github.com/Use-Refract/Refract/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
<a href="LICENSE"><img src="https://img.shields.io/github/license/Use-Refract/Refract" alt="MIT License"></a>
</p>

<p align="center">
<a href="#get-started">Get started</a> ·
<a href="#what-you-can-do">Features</a> ·
<a href="#run-it-for-your-team">Self-hosting</a> ·
<a href="docs/README.md">Documentation</a> ·
<a href="#questions">Questions</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/screenshots/hero-dark.webp">
  <img src="assets/screenshots/hero-light.webp" alt="Refract: the LaTeX editor with the assistant's proposed change shown as a diff, the assistant's explanation below it, and the compiled PDF beside them">
</picture>

## What is Refract?

Refract is a place to write papers, theses, slides and letters in LaTeX. You type on the left and see the finished PDF on the right. There is no TeX distribution to install: Refract compiles your document for you, and the first PDF works even offline.

If you connect an AI (your ChatGPT plan, an API key, or a model running on your own machine), an assistant can read your whole project, rewrite passages, fix compile errors and find papers to cite. It never changes your files on its own: it proposes changes, and you accept or reject each one.

Your projects are ordinary folders on your computer or your server, each with its full history. Nothing goes to a Refract cloud, because there isn't one.

## What you can do

- **Write and see the result at once.** Press <kbd>⌘↵</kbd> to compile. <kbd>⌘</kbd>-click in the PDF to jump to the source, or <kbd>⌘J</kbd> to go the other way. Errors point to the line, with a **Fix with AI** button.
- **Ask the assistant for anything.** "Make the abstract more direct", "turn this list into a table", "why doesn't this compile?". It works on a copy of your project and hands you the result as a diff to review.
- **Polish a sentence in place.** Select text and choose **Improve**, **Shorten**, **Fix grammar** or your own instruction. <kbd>Tab</kbd> accepts, <kbd>Esc</kbd> rejects.
- **Cite real papers.** Refract suggests papers for a passage from OpenAlex and arXiv, and builds each BibTeX entry from the publisher's record, never from the AI's memory. Citation checks catch missing, duplicate and unused references.
- **Never lose a version.** Every compile and accepted change is saved. Compare any two versions and restore a file or the whole project.
- **Start from a template.** Article, thesis, presentation, letter or CV, in English or Spanish. Or import a project from Overleaf or Prism as a .zip.
- **Stay within word limits.** Word counts per section, limits you set, and an AI suggestion when a section runs long.
- **Sync with GitHub** or any git server, and export any project as a .zip.

See the [full user guide](docs/user-guide.md) for everything else, from spellcheck to keyboard shortcuts.

<table>
  <tr>
    <td width="50%"><img src="assets/screenshots/quick-action.webp" alt="A quick action on a selected sentence, shown as an inline word diff"></td>
    <td width="50%"><img src="assets/screenshots/docked.webp" alt="The assistant docked as a side panel, next to a change under review and the PDF"></td>
  </tr>
  <tr>
    <td><b>Quick actions.</b> Improve a sentence and accept the word diff with <kbd>Tab</kbd>.</td>
    <td><b>The assistant.</b> Every change it proposes waits for your review.</td>
  </tr>
  <tr>
    <td><img src="assets/screenshots/history.webp" alt="The project history with the changes of an accepted AI edit"></td>
    <td><img src="assets/screenshots/templates.webp" alt="The template picker with article, thesis, presentation, letter and CV"></td>
  </tr>
  <tr>
    <td><b>History.</b> Every version with its changes; restore a file or the whole project.</td>
    <td><b>Templates.</b> Start from a polished article, thesis, presentation, letter or CV.</td>
  </tr>
  <tr>
    <td><img src="assets/screenshots/models.webp" alt="The model picker with reasoning levels"></td>
    <td><img src="assets/screenshots/projects.webp" alt="The project list in dark mode"></td>
  </tr>
  <tr>
    <td><b>Your choice of AI.</b> ChatGPT, API keys or local models, with reasoning levels.</td>
    <td><b>Projects.</b> All your work in one place, in light or dark mode.</td>
  </tr>
</table>

<sub>The paper in these screenshots is a made-up example, and the AI's answers come from a scripted test model.</sub>

## Get started

Pick your system. Each option includes everything Refract needs.

| System | Download |
|---|---|
| **macOS** 13 or later | [Apple silicon](https://github.com/Use-Refract/Refract/releases/latest/download/Refract-arm64.dmg) · [Intel](https://github.com/Use-Refract/Refract/releases/latest/download/Refract-amd64.dmg) |
| **Windows** 10 or 11 (x64) | `refract-…-windows-amd64.zip` from the [latest release](https://github.com/Use-Refract/Refract/releases/latest) |
| **Debian / Ubuntu** | `refract_…_amd64.deb` or `_arm64.deb` from the [latest release](https://github.com/Use-Refract/Refract/releases/latest) |
| **Other Linux** | `refract-…-linux-amd64.tar.gz` or `-arm64` from the [latest release](https://github.com/Use-Refract/Refract/releases/latest) |
| **Any system with Docker** | `ghcr.io/use-refract/refract` |

### macOS

1. Download the disk image for your Mac: [Apple silicon (M1 and later)](https://github.com/Use-Refract/Refract/releases/latest/download/Refract-arm64.dmg) or [Intel](https://github.com/Use-Refract/Refract/releases/latest/download/Refract-amd64.dmg). **Apple menu → About This Mac** tells you which one you have.
2. Open it and drag **Refract** to **Applications**.
3. Open Refract.

Or, with Homebrew: `brew install --cask use-refract/tap/refract-app`. The app updates itself.

### Windows

1. Download the file ending in **`-windows-amd64.zip`** from the [latest release](https://github.com/Use-Refract/Refract/releases/latest).
2. Right-click it, choose **Extract All…**, and extract it into a folder of your own.
3. Double-click **`Refract.cmd`** in that folder. If Windows warns about it, choose **More info → Run anyway**.

Refract opens in your browser. Keep the black window open while you work; closing it stops Refract.

### Linux

On **Debian or Ubuntu**, download the `.deb` from the [latest release](https://github.com/Use-Refract/Refract/releases/latest) and install it:

```sh
sudo apt install ./refract_1.0.0_amd64.deb
```

Then open **Refract (browser)** from your applications menu, or run `refract local`.

On **other distributions**, install git, then download and extract the `.tar.gz` and run `./bin/refract local` from its folder.

### Docker

```sh
openssl rand -base64 32 > refract.key && chmod 600 refract.key   # once: keep this file
docker run -d --name refract -p 127.0.0.1:8080:8080 -v refract-data:/data \
  -e REFRACT_SECRET_KEY="$(cat refract.key)" \
  -e REFRACT_AUTH=none -e REFRACT_ALLOWED_HOSTS=localhost \
  ghcr.io/use-refract/refract:1.0
```

Then open <http://localhost:8080>. This runs Refract for you alone, without sign-in, reachable only from this computer.

More detail for every system, including where your projects are saved and how to back them up, is in [Install Refract](docs/install.md).

### Your first document

1. Click **New → From a template…**, pick **Article** and create it.
2. Press <kbd>⌘↵</kbd> (<kbd>Ctrl</kbd>+<kbd>Enter</kbd> on Windows and Linux) to compile. The PDF appears on the right.
3. Edit the text and compile again. Every compile is saved in the history.
4. To use the assistant, open **Settings → Assistant** and connect an AI ([how](docs/ai-models.md)). Then open **Chats** in the sidebar and ask for a change.

Already have a project? Drop its .zip (from Overleaf, Prism or anywhere) on the project list.

## Connect an AI

Refract works without AI. To use the assistant, connect one of these in **Settings → Assistant**:

- **Your ChatGPT plan.** Click **Sign in with ChatGPT**. Requests count against your subscription, with no extra bill.
- **An API key** from OpenAI, Anthropic, Google Gemini, OpenRouter, Mistral, DeepSeek, xAI or Groq. You pay the provider for what you use.
- **A local model** through Ollama or LM Studio. It runs on your own machine, and your text never leaves it.

Details for each option are in [Connect an AI](docs/ai-models.md).

## Run it for your team

Refract can also run on a server, so a lab, a class or a team can use it from any browser. Each person has their own account, projects and AI connection.

A server with Docker and a domain name is enough. [Self-hosting](docs/self-hosting.md) walks you through it with Docker Compose and automatic https, and covers:

- **Sign-in:** passwords, Google or Microsoft (OpenID Connect), or Cloudflare Access; optional self-service sign-up by email.
- **Isolation:** a team mode that runs every compile in a sandbox, so people can't read each other's files.
- **Administration:** an admin page for accounts, usage and disk space, plus backups and upgrades.

## Documentation

| | |
|---|---|
| [Install](docs/install.md) | Every way to run Refract on your computer, data folders and backups |
| [User guide](docs/user-guide.md) | Everything Refract does, and the keyboard shortcuts |
| [Connect an AI](docs/ai-models.md) | ChatGPT, API keys and local models |
| [Self-hosting](docs/self-hosting.md) | A server for your team: sign-in, https, accounts, sandbox, backups |
| [Configuration](docs/configuration.md) | Every setting and command |
| [Security](docs/security.md) | How Refract protects your data |
| [Troubleshooting](docs/troubleshooting.md) | Common problems and their fixes |
| [Development](docs/development.md) | Building Refract and working on its code |

## Questions

**Do I need to install LaTeX?**
No. Refract compiles with [Tectonic](https://tectonic-typesetting.github.io), which is included and fetches the LaTeX packages a document needs. The most common ones come with Refract, so your first PDF works offline.

**Do I need to know LaTeX?**
It helps, but the templates give you a working document to edit, and the assistant can explain errors, write tables or reformat text for you.

**Do I need an AI subscription?**
No. Everything except the assistant, quick actions and paper suggestions works without one. If you have a ChatGPT plan, you can use it; otherwise an API key or a free local model works too.

**Where are my files? Can I leave?**
In a folder on your computer (or your server), as plain `.tex` files in a git repository. Export any project as a .zip or push it to GitHub whenever you like.

**Is it free?**
Yes. Refract is open source under the [MIT License](LICENSE). You only pay your AI provider, if you use one.

**Something doesn't work.**
See [Troubleshooting](docs/troubleshooting.md), or [open an issue](https://github.com/Use-Refract/Refract/issues).

## Contributing

Bug reports, fixes and ideas are welcome: see [CONTRIBUTING.md](CONTRIBUTING.md) and [Development](docs/development.md). If you use an AI coding agent, point it at [AGENTS.md](AGENTS.md).

Found a security problem? Please report it privately through the repository's **Security** tab (*Report a vulnerability*), not in a public issue.

## Acknowledgements

Refract stands on [Tectonic](https://tectonic-typesetting.github.io), [SyncTeX](https://github.com/jlaurens/synctex), [CodeMirror](https://codemirror.net), [PDF.js](https://mozilla.github.io/pdf.js/), [OpenAlex](https://openalex.org), [arXiv](https://arxiv.org) and [GoAI](https://github.com/zendev-sh/goai). Thank you to their authors and maintainers.

Refract is released under the [MIT License](LICENSE).
