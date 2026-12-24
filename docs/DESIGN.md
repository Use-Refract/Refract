# Design

How Refract looks and behaves. Read it before changing the interface. The reasons behind the product are in [PRODUCT.md](PRODUCT.md).

The values live in [`web/src/index.css`](../web/src/index.css) and are the source of truth: this page explains how to use them and doesn't repeat them.

## Character

A quiet frame around the document. The interface is neutral so that the text, the PDF and the changes under review are what stands out.

- **Grey frame, raised panels.** `--frame` is the background; the editor and the PDF are panels on top of it. Dark mode is designed separately, not inverted.
- **Colour means something.** Neutral by default. Green, amber and red are for success, warning and errors or destructive actions; diffs and LaTeX syntax have their own colours. Don't use colour as decoration.
- **One main action per area.** The dark filled button is for the thing people came to do, such as *Compile* or *Accept all*. The rest are quiet.
- **System fonts.** `--font-sans` for the interface, `--font-mono` for source and file names.

## Building

- Use the tokens for colour, radius, shadow and duration. If a value is missing, add a token with its light and dark versions.
- Start from the components in `web/src/components/ui` (shadcn, on Base UI) and Lucide icons. Don't add another component or icon library.
- Follow the nearest existing screen before inventing a pattern.

## Behaviour

- **Show the state truthfully.** Say what is happening, what finished and what failed. Never show success before it is true.
- **Errors say what to do next.** Point to the line or the setting, and offer the action that fixes it.
- **Prefer undo to confirmation.** Ask first only when something can't be undone.
- **Protect unsaved work.** Move between pages with `navigate` or `<Link>`, which wait for pending saves.
- **The keyboard comes first.** Frequent actions have a shortcut, and it appears in *Settings → Shortcuts*.

## Motion

Motion explains where something came from or went. Use the `--chatcn-duration-*` and `--ease-*` tokens, animate `transform` and `opacity`, and keep frequent and keyboard actions immediate. Respect `prefers-reduced-motion`.

## Words

- Plain and short, in sentence case. Name things as the person sees them, not as the code does.
- Every string goes through `t()` and has a Spanish translation. Spanish usually runs longer: check that it fits.

## Accessibility

Aim for WCAG 2.2 AA. Everything works with the keyboard and shows its focus, icon-only buttons have a name, text meets the contrast ratio in both themes, and colour is never the only signal.

## Before calling it done

Look at the real screen in light and dark, in a narrow window, in English and Spanish, and with empty, loading and error states. The Mac app uses WebKit, so check there too when layout or scrolling changes.
