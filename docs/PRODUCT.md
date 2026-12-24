# Product

What Refract is for, who it serves and what it leaves out. Read it before proposing or building a feature. How it looks and behaves is in [DESIGN.md](DESIGN.md); how it protects people is in [security.md](security.md).

## What it is

A place to write LaTeX with an AI assistant that shows every change before making it. The editor and the PDF sit side by side, citations come from real records, and every version is saved. It runs on your own computer or your own server, and it is free and open source.

## Who it is for

**One person writing a paper, a thesis, slides or a letter**, often moving from Overleaf or Prism. They may know little LaTeX and shouldn't need a terminal, a TeX distribution or an AI subscription to get a first PDF.

A lab or a class can share a server. Each person still has their own account, projects and AI connection: a shared server is many people working separately, not a team workspace.

## Principles

1. **The person decides.** The assistant works on a copy and proposes a diff. Nothing it writes reaches a project until someone accepts it.
2. **Nothing gets lost.** Every compile and accepted change is a version. Deleting goes through the trash, and actions can be undone.
3. **Your files are yours.** Projects are ordinary folders with git history. Leaving is always possible, by .zip or git.
4. **No Refract cloud.** Nothing is sent to a Refract service, because there isn't one. What does leave the computer, and where it goes, is listed in [security.md](security.md#what-stays-where).
5. **AI is optional.** Writing, compiling, history and search work without it. With it, people bring their own plan, key or local model.
6. **Citations are never invented.** BibTeX entries come from the publisher's record, not from the model.
7. **It works on first open.** The first PDF compiles offline, with nothing to install or configure.

## What it is not

These are decisions, not gaps. Don't build towards them without agreeing on it in an issue first.

- **No real-time collaboration.** No shared cursors or simultaneous editing.
- **No hosted or paid version.** No plans, quotas or billing.
- **Not a team product.** No organizations or shared workspaces.
- **Not a general text editor.** Features serve writing and compiling LaTeX.

## Deciding what to build

Prefer the obstacle that most stops people from continuing to write in Refract. Then ask:

- Does it help the person writing alone?
- Does it work without AI, without an account and without a network where it reasonably can?
- Can it be undone, and does it fail without losing text?
- Is it worth one more thing on the screen?

The order of work is on the [web and self-hosted board](https://github.com/orgs/Use-Refract/projects/3) and the [desktop board](https://github.com/orgs/Use-Refract/projects/2).
