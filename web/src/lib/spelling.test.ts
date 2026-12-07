import { test } from 'node:test'
import assert from 'node:assert/strict'
import { detectLanguage, languageTag, nonProseRanges, resolveSpellLanguage } from './spelling.ts'

// The prose left once the excluded ranges are cut out, with a marker where each one was.
const prose = (s: string) => {
  let out = ''
  let at = 0
  for (const [f, t] of nonProseRanges(s)) {
    out += s.slice(at, f) + '·'
    at = t
  }
  return (out + s.slice(at)).replace(/·+/g, '·')
}

test('commands are excluded but their prose arguments are not', () => {
  assert.equal(prose(String.raw`A \textbf{bold word} here`), 'A ·{bold word} here')
})

test('key arguments are excluded', () => {
  assert.equal(prose(String.raw`See \cref{fig:xyzzy} and \cite[p.~3]{knuthxx}.`), 'See · and ·.')
  assert.equal(prose(String.raw`\usepackage[utf8]{inputenc} \label{sec:foo}x`), '· ·x')
  assert.equal(prose(String.raw`\includegraphics[width=3cm]{figs/qwerty.png}`), '·')
  assert.equal(prose(String.raw`\begin{figure}[h] ok \end{figure}`), '· ok ·')
})

test('only the first argument of href and textcolor is a key', () => {
  assert.equal(prose(String.raw`\href{http://x.y/zzq}{click here}`), '·{click here}')
  assert.equal(prose(String.raw`\textcolor{redd}{real words}`), '·{real words}')
})

test('math is excluded in all its forms', () => {
  assert.equal(prose(String.raw`a $x_{qq}$ b \(yy\) c \[zz\] d $$ww$$ e`), 'a · b · c · d · e')
  assert.equal(prose('\\begin{align*}\nxxyy &= 1\n\\end{align*} after'), '· after')
  assert.equal(prose(String.raw`costs \$5 and more`), 'costs ·5 and more')
})

test('an unmatched dollar does not swallow the paragraph', () => {
  assert.equal(prose('a $ b\n\nnext paragraph'), 'a · b\n\nnext paragraph')
})

test('comments run to the end of the line, escaped percent does not start one', () => {
  assert.equal(prose('text % commentt\nnext'), 'text ·\nnext')
  assert.equal(prose(String.raw`50\% sure`), '50· sure')
})

test('verbatim-like environments and \\verb are excluded', () => {
  assert.equal(prose('\\begin{lstlisting}\nfoo bar\n\\end{lstlisting} out'), '· out')
  assert.equal(prose('\\begin{minted}{python}\nprint(zz)\n\\end{minted}x'), '·x')
  assert.equal(prose(String.raw`use \verb|%$ xx| now`), 'use · now')
})

test('unterminated constructs do not throw', () => {
  for (const s of ['\\begin{verbatim} open', '\\cite{', '\\verb', '\\[ x', '\\', '$', '\\begin{', '\\href{a']) {
    assert.doesNotThrow(() => nonProseRanges(s))
  }
})

test('ranges are sorted, merged and in bounds', () => {
  const s = String.raw`\a\b $x$ % c` + '\n' + String.raw`\cite{k}`
  const r = nonProseRanges(s)
  for (let i = 0; i < r.length; i++) {
    assert.ok(r[i][0] < r[i][1] && r[i][1] <= s.length)
    if (i) assert.ok(r[i][0] > r[i - 1][1])
  }
})

test('babel: the last known language is the main one', () => {
  assert.equal(detectLanguage(String.raw`\usepackage[english,spanish]{babel}`), 'es')
  assert.equal(detectLanguage(String.raw`\usepackage[main=french,english]{babel}`), 'fr')
  assert.equal(detectLanguage(String.raw`\usepackage[main=spanish,english]{babel}`), 'es')
  assert.equal(detectLanguage(String.raw`\usepackage[english,main=spanish]{babel}`), 'es')
  assert.equal(detectLanguage(String.raw`\usepackage[main=spanish,english]{babel}\setmainlanguage{german}`), 'de')
  assert.equal(detectLanguage(String.raw`\usepackage[ngerman]{babel}`), 'de')
  assert.equal(detectLanguage(String.raw`\usepackage[brazil]{babel}`), 'pt-BR')
})

test('class options count for babel', () => {
  assert.equal(detectLanguage(String.raw`\documentclass[a4paper,spanish]{article}\usepackage{babel}`), 'es')
  assert.equal(detectLanguage(String.raw`\documentclass[spanish]{article}`), undefined)
  assert.equal(detectLanguage(String.raw`\documentclass[french]{article}\usepackage[english]{babel}`), 'en')
})

test('polyglossia', () => {
  assert.equal(detectLanguage(String.raw`\setmainlanguage{german}`), 'de')
  assert.equal(detectLanguage(String.raw`\setdefaultlanguage[variant=american]{english}`), 'en-US')
})

test('commented-out and absent declarations are ignored', () => {
  assert.equal(detectLanguage(String.raw`% \usepackage[french]{babel}`), undefined)
  assert.equal(detectLanguage('hello'), undefined)
})

test('language names and resolution order', () => {
  assert.equal(languageTag('Francais'), 'fr')
  assert.equal(languageTag('klingon'), undefined)
  assert.equal(resolveSpellLanguage('ca', 'es', 'en'), 'ca')
  assert.equal(resolveSpellLanguage('', 'es', 'en'), 'es')
  assert.equal(resolveSpellLanguage('', undefined, 'en'), 'en')
  assert.equal(resolveSpellLanguage('', undefined, ''), 'en')
})

test('an unfinished \\[, \\( or math environment only excludes itself, so the text below stays checked', () => {
  for (const open of [String.raw`\[ x = `, String.raw`\( x = `, String.raw`\begin{equation} x = `]) {
    const text = `Intro.\n\n${open}\n\nBelow this is prose.`
    const r = nonProseRanges(text)
    const at = text.indexOf('Below')
    assert.ok(!r.some(([a, b]) => a <= at && at < b), open)
  }
})
