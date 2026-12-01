# Spike X3: manual checklist

Things the self-test cannot see. Run each on Windows 11 (WebView2) and Ubuntu 24.04 (WebKitGTK), with the unlocked desktop session of the VM. Build and install as in `desktop/README.md` ("Running the spike"), then start the app **without** `REFRACT_SPIKE_SELFTEST` (a normal launch). Mark each line pass / fail / note.

On Ubuntu the VM's GNOME session locks itself after idle; unlock it (or switch the lock off for the run) before starting, or the window is not shown and PDF.js does not paint.

Preparation: in the app create a project from the "Article" template, so there is a project with a `main.tex`.

1. **Save dialog, blob download (question 5).** Project menu, Export as .zip. A native save dialog opens, the suggested name is the project name plus `.zip`. Save it; open the zip.
2. **Save dialog, PDF.** Compile, then use the PDF download button. Same checks, name ends in `.pdf`.
3. **Name cleaning.** Rename the project to `Thesis: Draft/2` and export again. The dialog suggests a name without `/`, `\` or `:` (they become `-`). Cancel the dialog: nothing is written, the app stays usable.
4. **File input import (question 6).** Import, From zip: pick a project `.zip` through the file dialog. The project opens.
5. **Folder picker (`webkitdirectory`).** Import, From folder: pick a folder with a `main.tex`. The project opens with the files.
6. **Folder drop.** Drag a folder from the file manager onto the project list. The project is imported. Repeat with a `.zip` file dropped. (`dragDropEnabled` is off, so the page must get the drop, not Tauri.)
7. **File drop into a project.** Drag an image into the file tree of an open project. It is added.
8. **Dialogs (question 7).** Make an edit and use a control that asks for confirmation (delete a file): the `confirm` dialog shows and both answers work. Edit a file and close the window straight away: the app saves the edit first (the quit flush) and no data is lost; check the file after reopening.
9. **`beforeunload`.** With unsaved typing, press F5 (reload) or navigate to the project list through the sidebar: no hang, no lost text.
10. **Clipboard.** Copy text out of the editor and paste it back; copy a citation or a link from the UI; paste text from another application into the editor.
11. **Shortcuts.** In the editor: Ctrl+Enter compiles, Ctrl+S saves (the status line says Saved and the browser's own save dialog does not open), Ctrl+F opens the editor's search (not the web view's), Ctrl+P does not open a print dialog or opens the app's own command (note which). Ctrl+J syncs to the PDF. Repeat after clicking in the PDF pane.
12. **PDF.js (question 10).** The compiled PDF is readable, scrolls smoothly, zoom (Fit, +, -) works, text can be selected, SyncTeX jump from a PDF click to the source and back (Ctrl+J) works.
13. **CodeMirror (question 10).** Typing has no lag, selection and undo/redo work, the cursor and IME composition behave (try an accent such as `é` through a dead key).
14. **Links.** In the app, open Settings and a link to an external site (for example in an assistant answer or the About text): it opens in the default browser and the app window does not navigate. A `mailto:` link opens the mail client.
15. **Window.** Resize, maximize and restore, close with the title bar button. Quitting takes no more than a few seconds with an idle server; `tasklist` / `pgrep` show no `refract`, `tectonic` or `git` of the app afterwards.
16. **Single instance / second launch.** Start the app twice. Note what happens (a second window, an error from `refract local` about the data folder being in use, or nothing). The spike has no single-instance handling.
17. **Windows only: console windows.** Compile a document and make a few edits while watching the screen: no console window flashes at any time (the self-test checks window classes during the run; this is the visual confirmation).
18. **Windows only: installer.** Run `Refract_0.0.1_patched_x64-setup.exe` by hand: no admin prompt (per-user), the install folder shown on the directory page is `%LocalAppData%\Programs\Refract`, a Start menu entry appears, Apps and features lists it, uninstall removes the program but leaves `%LocalAppData%\Refract` (the data folder) untouched.
19. **Ubuntu only: launcher.** `sudo apt install ./Refract_*_arm64.deb` (or `dpkg -i`), start "Refract" from the Activities overview (the spike names its package `refract`, the same as the CLI package; X7 must pick another name), and check the application icon.
20. **Ubuntu only: DMABUF.** On real hardware (NVIDIA, or Intel/AMD with Mesa) check the window is not blank. If it is, start again with `WEBKIT_DISABLE_DMABUF_RENDERER=1` and record the GPU and driver. The Apple-virtualized VM used for the spike renders without the variable.
21. **Ubuntu 22.04.** Repeat items 1, 11, 12 and 13 on 22.04 (WebKitGTK 2.4x): the self-test results in `desktop/README.md` were collected on 24.04 only.
