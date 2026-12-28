---
name: verify
description: Check that a change to Refract really works before committing it or calling it done. Runs the checks that match the files changed, then exercises the change in the real app and looks at the result. Use before commits that touch code, after fixing a bug, or when asked to verify, test or show a change.
---

# Verify a change

Prove the change works, in proportion to what it touches. Don't repeat a check that passed if nothing relevant has changed since.

## 1. Pick the checks

Look at `git status -s` and `git diff HEAD --stat`, then run every row that applies. Rows are independent: run them in parallel.

| Changed | Run |
|---|---|
| Go (`cmd/`, `internal/`) | `go vet ./... && go test ./...` |
| Web (`web/src`, `web/e2e`) | `node --test web/src/*.test.ts web/src/lib/*.test.ts` |
| Web (`web/`) | `cd web && npx tsc --noEmit && npm run fmt:check && npm run lint` |
| Python in `scripts/` | `python3 -m unittest discover -s scripts -p 'test_*.py'` |
| Swift (`macos/`) | `make mac-test` (macOS only) |
| Only docs or comments | Nothing to run: check links and commands in the text |

- A new worktree has no `web/node_modules`: run `cd web && npm ci` first.
- Never run `npx tsc -b`: it writes `.js` files next to the sources.
- While iterating, run one package (`go test ./internal/<pkg>/...`) or one test file. Run the full rows once, at the end.
- `internal/compile` runs real compiles and takes most of the Go time, a couple of minutes. Run it in the background while you do the rest.

## 2. Use the app

Needed when behaviour a person can see has changed: the interface, compiling, the PDF, the assistant, sign-in or an API route.

The browser tests start the real binary with an empty data folder and a scripted model, so they never touch `data/`. They need Tectonic and Google Chrome.

```sh
make build
cd web && REFRACT_E2E_PORT=18290 REFRACT_E2E_MODEL_PORT=18291 npx playwright test --project=chrome e2e/<area>.spec.ts
```

- Pick the specs for the area changed; `e2e/smoke.spec.ts` covers open, edit, compile and see the PDF. Rebuild first: the binary embeds the web app.
- Choose ports nobody is using, so another checkout can run at the same time.
- If no spec covers the change, add one. A bug fix gets a test that fails without the fix.
- Run all of `make e2e BROWSER=all` only when the change reaches compiling, the PDF or navigation, or before a release. CI runs both browsers on every pull request.

For a visual change, also take screenshots (`page.screenshot`) and **open the images**. Check light and dark, a narrow window, English and Spanish, and compare with [docs/DESIGN.md](../../../docs/DESIGN.md).

## 3. When something fails

- Fix the cause. Don't raise a timeout, add a retry or skip a test to get a pass.
- A test that passes on a second run is flaky, not fixed. Look for an open issue and report it.
- A failure only in WebKit is a bug in the Mac app.
- Stop only the servers you started, by process id. Another checkout may be running its own.

## 4. Report

List what you ran and its result, what you looked at in the app, and anything you did not check and why. Never report a check you didn't run.
