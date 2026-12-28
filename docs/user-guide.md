# Using Refract

A tour of everything Refract does, in the order you are likely to need it. Shortcuts are written for macOS: on Windows and Linux, read <kbd>Ctrl</kbd> for <kbd>⌘</kbd>. Hold <kbd>⌘</kbd> anywhere in Refract (or press <kbd>?</kbd>) to see them all.

- [Projects](#projects)
- [Writing](#writing)
- [Compiling and the PDF](#compiling-and-the-pdf)
- [The assistant](#the-assistant)
- [Quick actions](#quick-actions)
- [References and citations](#references-and-citations)
- [Word counts and limits](#word-counts-and-limits)
- [Fonts](#fonts)
- [History, sync and export](#history-sync-and-export)
- [Your account](#your-account)
- [Keyboard shortcuts](#keyboard-shortcuts)

## Projects

**Start a project** from the project list with **New**:

- **Blank project**: an empty `main.tex`.
- **From a template…**: an article (with equations, a results table and references), a thesis (cover, contents, chapters and appendix), a Beamer presentation (eight widescreen slides), a formal letter or a one-page CV. Choose **English** or **Español**: the sample text, headings, labels and dates, and the section file names (`sections/introduction.tex` or `secciones/introduccion.tex`), follow it. Metadata and layout stay at the top of `main.tex`. All templates compile without extra images or bibliography tools.
- **Your own templates**: **Save as template…** in a project's menu keeps a private copy of its current files. Projects created from it are independent: chats, remotes and build output are not copied, and later changes to either side don't affect the other.

**Import** an existing project as a .zip (from Overleaf, Prism or anywhere else) or a folder, or drop it on the page. Imports are limited to 200 MB and 5,000 files, and can't write outside the project.

> **Coming from Overleaf?** Refract compiles with XeLaTeX (through Tectonic), while Overleaf uses pdfLaTeX by default. Refract's project checks point out what won't work and how to fix it: packages that need shell escape, fonts missing from the project, or pdfTeX-only settings such as `\pdfminorversion=7` (delete them, or wrap them in `\ifdefined\pdfminorversion … \fi`).

**Delete** a project and it moves to the trash. Restore it within 30 days, or delete it for good from there.

## Writing

- **Editor:** tabs, autosave and LaTeX syntax highlighting. <kbd>⌘S</kbd> saves at once.
- **Completion** as you type: commands with their arguments and a short description, environments (`\begin{…}` closes itself), `\ref` from your labels, `\cite` from your `.bib` files (with author, year and title) and file paths in `\input`, `\include` and `\includegraphics`. <kbd>Ctrl</kbd>+<kbd>Space</kbd> shows completions.
- **Outline:** a collapsible list of headings under the file tree, following `\input` and `\include`. Click one to jump to it.
- **Figures:** type `\image` to choose one of the project's images by its thumbnail. It inserts a complete `figure`, ready for the caption; the document needs `\usepackage{graphicx}`.
- **Fold sections** with the arrow beside each heading, or all at once from the command palette (⌘K). Jumping to a place inside a folded section opens it.
- **Sticky scroll** keeps the enclosing sections and environments at the top of the editor as you scroll.
- **Spellcheck** underlines misspelled words with your browser's spellchecker, skipping LaTeX commands, keys, paths, math, comments and code. The language comes from `babel` or `polyglossia`, or from **Document language** in the project menu. Chrome checks with the languages enabled in its own settings; Safari and the Mac app use the macOS dictionaries.
- **Search in project** (<kbd>⇧⌘F</kbd>, or the **Search** tab in the sidebar) finds text across all files as you type, with options for case, whole word and regular expressions. It includes unsaved edits, skips files over 2 MB and lists up to 2,000 matches.
- **Command palette** (<kbd>⌘K</kbd>): every action, file and heading, a keystroke away.
- **Safe saves:** if a file changed elsewhere since you opened it (another tab, a git pull, a restore), Refract never overwrites it silently. It keeps your text and offers to **Compare**, **Keep mine** or **Use the other version**.

Sticky scroll, spellcheck and the word counter can be turned on or off in **Settings → Editor**. The interface comes in English and Spanish, in light and dark themes, and can be installed as an app from the browser.

## Compiling and the PDF

Press <kbd>⌘↵</kbd> to compile. Refract uses [Tectonic](https://tectonic-typesetting.github.io): there is no TeX distribution to install, and packages are fetched and cached the first time a document needs them. Errors and warnings are listed with their file and line, each with **Fix with AI**.

- **Jump between source and PDF:** <kbd>⌘J</kbd> shows the cursor's position in the PDF; <kbd>⌘</kbd>-click in the PDF jumps to the source.
- **Search the PDF:** <kbd>⌘F</kbd> with the PDF focused highlights matches on every page. It ignores case and handles ligatures and hyphenation at line breaks (a compound like `state-of-the-art` split across lines may need to be searched without the hyphen). Scanned images need OCR first.
- **Links:** the table of contents, citations and cross-references jump to their target and keep your zoom. Next to each cited bibliography entry, a return arrow takes you back to where it was cited; if it was cited several times, pick the occurrence. These viewer controls are not added to the downloaded PDF.
- **Right-click** in the PDF to go to the source, zoom or download.
- **Bibliographies:** `bibtex` and `natbib` work everywhere. `biblatex` with `backend=biber` works in the Mac app, the Linux packages and the Docker image, which include biber. On Windows, and when building from source, use `backend=bibtex`.

## The assistant

Open a chat from the sidebar's **Chats** tab. It can float over the editor or dock beside the PDF, and you can have one chat per topic.

- **It works on your whole project:** it can list, read, search, edit and create files, compile and fix its own errors, search for papers and add citations.
- **It never edits behind your back.** It works on a separate copy of the project, so you can keep writing while it runs. When it's done, its changes arrive as a review: a diff per file, which you accept or reject all at once or file by file. Accepting creates one version in the history; rejecting leaves no trace.
- **You see how it thinks:** when the model provides its reasoning, Refract shows it while it works and folds it away once it answers.
- **Pick the model** and reasoning level in the picker under the chat. Each chat remembers its own.

### Project instructions

A `REFRACT.md` file at the project's root tells the assistant what to always respect in this project: journal style, spelling, notation, what not to touch. Create it from the project menu (**Project instructions**). It is an ordinary file, versioned and exported with the project. Ask the assistant to remember something and it proposes an edit to it, which you review like any other change.

The assistant reads the file's first 8 KB on every turn, and quick actions its first 2 KB; text inside `<!-- -->` comments is ignored. The file can't override the assistant's own rules, such as never inventing citations.

## Quick actions

Select text and a small toolbar offers **Improve**, **Shorten**, **Fix grammar**, **Table** and **Explain**, or type your own instruction with <kbd>⌘K</kbd>. The result appears in place as a word diff: <kbd>Tab</kbd> accepts it, <kbd>Esc</kbd> rejects it.

## References and citations

- **Find papers for a passage:** the assistant turns the passage into searches in [OpenAlex](https://openalex.org) (published work) and [arXiv](https://arxiv.org) (preprints), and suggests papers that support it, with a reason for each.
- **Cite one:** Refract adds the BibTeX entry to your `.bib` file from the publisher's (doi.org) or arXiv record, never written by a model, and places `\cite{…}` in the text as a change you review.
- **Cite a specific paper** by pasting its DOI, arXiv id or URL.

### Citation checks

**Citation checks** in the project menu review the selected main document, the files it includes and the bibliographies it loads. No AI connection is needed. They find:

- citations with no matching bibliography entry;
- duplicate keys, and duplicate works under different keys;
- incomplete entries;
- bibliography entries that are never cited.

**Check DOIs online** asks doi.org whether each DOI exists. For an incomplete entry with a DOI or arXiv id, **Review source metadata** proposes a corrected entry that keeps your citation key and your own extra fields; accept it with <kbd>Tab</kbd> or reject it with <kbd>Esc</kbd>.

Limits: the checks don't expand custom macros or evaluate conditional LaTeX. `\nocite{*}` counts every entry as used, and `crossref`/`xdata` dependencies are followed. Alternate drafts, independent subdocuments and bibliographies the document doesn't load are left out, and files over 8 MB are skipped.

## Word counts and limits

Turn on **Word count** in **Settings → Editor**, or press <kbd>⌘⇧M</kbd>.

- **Totals:** the outline shows the document's total and each section's count, including its subsections and included files. Counts refresh when you save.
- **Selections:** select text in the editor or the PDF to count just that passage.
- **What counts:** commands, comments, formulas, citation keys and the bibliography are left out; headings, footnotes, captions and tables are included. Turn off **Include titles** to leave out titles and section headings too.

**Word limits.** Right-click a section's heading or text and choose **Word limit…**, or select any passage and choose **Word limit for selection…**. Words beyond the limit are highlighted in red. A limit inside another follows its own maximum.

When a section is over its limit, **Suggest a shorter version** asks your AI for a version that keeps the main ideas, facts, citations and valid LaTeX while fitting the limit. The suggestion is counted again before it appears as a diff for you to accept or reject; if you edit the text meanwhile, it is discarded.

Limits are saved per project and file in this browser, follow your edits and survive renames. Turning the counter off hides them and keeps them for later.

Counting uses a prose parser, not a TeX engine: custom macros, conditional text and generated references are not expanded. Each included file counts once; missing files, repeated includes and cycles mark a total as partial.

## Fonts

Name a font with `fontspec`, such as `\setmainfont{Open Sans}`, and Refract prepares it when you compile. It looks first for `.ttf` and `.otf` files in your project, then in the TeX distribution (Latin Modern, TeX Gyre), and otherwise downloads it from Google Fonts, with its regular, bold, italic and bold italic faces.

- Your `.tex` files are left unchanged; generated files go in the project's private `.refract/` folder.
- Only the family name is sent to Google, never your text. Downloaded fonts are cached and shared between projects; fonts you upload stay private to the project.
- For a font Google Fonts doesn't have, add its licensed font files to the project.
- A font that can't be found is reported when you compile. Refract never silently replaces it with another.

Administrators can turn the downloads off with `REFRACT_FONT_DOWNLOADS=0`.

## History, sync and export

- **History:** every project is a git repository. Compiling, accepting AI changes and restoring old versions each create a version. The **History** view shows each version's changes and restores a single file or the whole project, as a new version.
- **Git remotes:** push to and pull from any https git remote with a token, optionally after every change (**auto-push**).
- **GitHub:** connect your GitHub account in **Settings → Integrations** to pick or create repositories from Refract.
- **Export** any project as a .zip at any time.

<details>
<summary>How Refract protects your git tokens</summary>

A saved token is only sent to the host and port it was saved for (changing the remote to another host asks for a new one), and the GitHub account's token only to GitHub. Git never follows a redirect while sending a token, so a renamed or moved repository needs its new URL. Git runs without the server's `GIT_*` environment (except `GIT_EXEC_PATH`, `GIT_SSL_CAINFO` and `GIT_SSL_CAPATH`), and Refract refuses a project whose own git configuration has `url`, `http`, `include` or `credential` settings. With `REFRACT_OUTBOUND=public`, remotes must be public addresses.

</details>

## Your account

On a Refract with sign-in, **Settings → Account** lets you:

- change your password and language;
- see where you are signed in, and sign out one device or all the others;
- **Export my data**: a ZIP with your projects (with their full history), chats and settings, prepared in the background. Passwords and connection credentials are not included;
- delete your account and everything in it.

Each person's projects, chats, AI connections and GitHub account are their own: nothing is shared between accounts.

## Keyboard shortcuts

| Keys | Action |
|---|---|
| <kbd>⌘K</kbd> | Command palette; with text selected, quick actions |
| <kbd>⇧⌘F</kbd> | Search in the project |
| <kbd>⌘↵</kbd> | Compile |
| <kbd>⌘J</kbd> | Show the cursor's position in the PDF |
| <kbd>⌘</kbd>-click in the PDF | Jump to the source |
| <kbd>⌘F</kbd> in the PDF | Search the PDF |
| <kbd>⌘S</kbd> | Save now (it also saves on its own) |
| <kbd>⌘⇧M</kbd> | Turn the word counter on or off |
| <kbd>Ctrl</kbd> <kbd>Space</kbd> | Show completions (<kbd>Tab</kbd> or <kbd>↵</kbd> accepts one) |
| <kbd>Tab</kbd> / <kbd>Esc</kbd> | Accept / reject a suggestion in the editor |
| <kbd>↵</kbd> / <kbd>⇧↵</kbd> | Send / new line in the chat |
