// Pure helpers for spellchecking LaTeX: which ranges are not prose, and which language the document is in.
// The editor extension is in spellcheck.ts; this file has no DOM or CodeMirror so it can be tested alone.

export type Range = [from: number, to: number]

// Environments whose whole body is not prose.
const literalEnvs = new Set([
  'verbatim',
  'verbatim*',
  'Verbatim',
  'Verbatim*',
  'lstlisting',
  'minted',
  'comment',
  'alltt',
])
const mathEnvs = new Set(
  ['equation', 'align', 'alignat', 'flalign', 'gather', 'multline', 'eqnarray', 'math', 'displaymath', 'split'].flatMap(
    (n) => [n, `${n}*`],
  ),
)
// Commands whose first mandatory argument (and optional arguments) is a key, path or name.
const keyCommands = new Set(
  [
    'ref eqref cref Cref crefrange Crefrange autoref pageref nameref vref Vref label',
    'usepackage RequirePackage documentclass LoadClass input include includeonly subfile import',
    'includegraphics graphicspath bibliography bibliographystyle addbibresource addglobalbib',
    'url path href nolinkurl hyperlink hypertarget hyperref',
    'setdefaultlanguage setmainlanguage setotherlanguage selectlanguage foreignlanguage',
    'usetikzlibrary usepgflibrary color definecolor textcolor colorbox pagecolor pagestyle thispagestyle',
    'newcounter setcounter addtocounter setlength addtolength hspace vspace hspace* vspace* newtheorem',
    'bibitem nocite glsadd gls Gls glspl acrshort acrlong acrfull',
  ]
    .join(' ')
    .split(' '),
)
const citeLike = /^[A-Za-z]*cite[A-Za-z]*\*?$/

const isLetter = (c: string) => /[A-Za-z]/.test(c)

// The end of the group starting at `at` (a `{` or `[`), or -1. Escaped brackets and nesting are honoured; a blank line ends the search.
function groupEnd(text: string, at: number, open: string, close: string): number {
  let depth = 0
  const limit = Math.min(text.length, at + 2000)
  for (let i = at; i < limit; i++) {
    const c = text[i]
    if (c === '\\') i++
    else if (c === open) depth++
    else if (c === close && --depth === 0) return i + 1
    else if (c === '\n' && /^\n[ \t]*\n/.test(text.slice(i, i + 40))) return -1
  }
  return -1
}

function skipSpace(text: string, i: number) {
  while (i < text.length && (text[i] === ' ' || text[i] === '\t')) i++
  return i
}

// The end of `[..]` groups and one `{..}` group after position `i`; `i` when there is none.
function argsEnd(text: string, i: number, braces = 1): number {
  let end = i
  for (;;) {
    const j = skipSpace(text, end)
    if (text[j] === '[') {
      const e = groupEnd(text, j, '[', ']')
      if (e < 0) return end
      end = e
    } else break
  }
  for (let n = 0; n < braces; n++) {
    const j = skipSpace(text, end)
    if (text[j] !== '{') break
    const e = groupEnd(text, j, '{', '}')
    if (e < 0) break
    end = e
  }
  return end
}

// The closing `end` of a `\begin{name}` body, as the range end; the end of the text for verbatim-like environments
// (LaTeX reads those to the end too), -1 for an unfinished math environment.
function envEnd(text: string, from: number, name: string): number {
  const marker = `\\end{${name}}`
  const at = text.indexOf(marker, from)
  if (at >= 0) return at + marker.length
  return mathEnvs.has(name) ? -1 : text.length
}

/**
 * Ranges of `text` the browser should not spellcheck: commands and their key arguments, math, comments,
 * verbatim-like environments and `\verb`. Sorted and merged; everything else is prose.
 * It is a single pass over the text, not a parser: unbalanced input degrades to fewer exclusions.
 */
export function nonProseRanges(text: string): Range[] {
  const out: Range[] = []
  const add = (from: number, to: number) => {
    if (to <= from) return
    const last = out[out.length - 1]
    if (last && from <= last[1]) last[1] = Math.max(last[1], to)
    else out.push([from, to])
  }
  let i = 0
  const n = text.length
  while (i < n) {
    const c = text[i]
    if (c === '%') {
      const e = text.indexOf('\n', i)
      const end = e < 0 ? n : e
      add(i, end)
      i = end
    } else if (c === '$') {
      const display = text[i + 1] === '$'
      const open = display ? 2 : 1
      let j = i + open
      let close = -1
      for (; j < n; j++) {
        if (text[j] === '\\') j++
        else if (text[j] === '$' && (!display || text[j + 1] === '$')) {
          close = j + open
          break
        } else if (text[j] === '\n' && /^\n[ \t]*\n/.test(text.slice(j, j + 40))) break
      }
      if (close < 0) {
        add(i, i + open) // an unmatched dollar: leave the paragraph alone
        i += open
      } else {
        add(i, close)
        i = close
      }
    } else if (c === '\\') {
      i = command(text, i, add)
    } else i++
  }
  return out
}

// Handles the command or control symbol at `i`; returns where scanning continues.
function command(text: string, i: number, add: (from: number, to: number) => void): number {
  const n = text.length
  const next = text[i + 1] ?? ''
  if (next === '(' || next === '[') {
    const closer = next === '(' ? '\\)' : '\\]'
    const at = text.indexOf(closer, i + 2)
    // Unmatched while typing: exclude only the opener, like an unmatched dollar, so the rest stays checked.
    const end = at < 0 ? i + 2 : at + 2
    add(i, end)
    return end
  }
  if (!isLetter(next)) {
    add(i, Math.min(i + 2, n)) // \% \$ \\ \& \, …
    return i + 2
  }
  let j = i + 1
  while (j < n && isLetter(text[j])) j++
  const name = text.slice(i + 1, j)
  if (text[j] === '*') j++
  const full = text.slice(i + 1, j)
  add(i, j)

  if (name === 'verb') {
    const delim = text[j]
    if (!delim || delim === ' ' || delim === '\n') return j
    const close = text.indexOf(delim, j + 1)
    const nl = text.indexOf('\n', j + 1)
    const end = close >= 0 && (nl < 0 || close < nl) ? close + 1 : nl < 0 ? n : nl
    add(j, end)
    return end
  }
  if (name === 'begin' || name === 'end') {
    const k = skipSpace(text, j)
    if (text[k] !== '{') return j
    const close = text.indexOf('}', k)
    if (close < 0 || close - k > 60) return j
    const env = text.slice(k + 1, close)
    add(k, close + 1)
    if (name === 'begin' && (literalEnvs.has(env) || mathEnvs.has(env))) {
      const end = envEnd(text, close + 1, env)
      if (end < 0) return close + 1 // an unfinished math environment: leave the rest alone
      add(close + 1, end)
      return end
    }
    // \begin{figure}[htbp]: placement and options are not prose.
    const end = argsEnd(text, close + 1, 0)
    add(close + 1, end)
    return end
  }
  if (keyCommands.has(full) || keyCommands.has(name) || citeLike.test(full)) {
    // \href{url}{text} and \foreignlanguage{lang}{text}, \textcolor{c}{text}: only the first argument is a key.
    const end = full === 'hyperref' ? argsEnd(text, j, 0) : argsEnd(text, j)
    add(j, end)
    return end
  }
  return j
}

// Babel / polyglossia language names to BCP 47 tags.
const names: Record<string, string> = {
  english: 'en',
  british: 'en-GB',
  ukenglish: 'en-GB',
  uk: 'en-GB',
  australian: 'en-AU',
  canadian: 'en-CA',
  american: 'en-US',
  usenglish: 'en-US',
  us: 'en-US',
  spanish: 'es',
  espanol: 'es',
  french: 'fr',
  francais: 'fr',
  frenchb: 'fr',
  german: 'de',
  ngerman: 'de',
  germanb: 'de',
  austrian: 'de-AT',
  naustrian: 'de-AT',
  swissgerman: 'de-CH',
  nswissgerman: 'de-CH',
  italian: 'it',
  portuguese: 'pt',
  portuges: 'pt',
  brazil: 'pt-BR',
  brazilian: 'pt-BR',
  catalan: 'ca',
  dutch: 'nl',
  swedish: 'sv',
  norsk: 'nb',
  norwegian: 'nb',
  danish: 'da',
  finnish: 'fi',
  polish: 'pl',
  czech: 'cs',
  russian: 'ru',
  ukrainian: 'uk',
  greek: 'el',
  turkish: 'tr',
  galician: 'gl',
  basque: 'eu',
  romanian: 'ro',
  hungarian: 'hu',
}

/** BCP 47 tag of a babel/polyglossia language name, or undefined when unknown. */
export function languageTag(name: string): string | undefined {
  return names[name.trim().toLowerCase()]
}

/**
 * The main language of a LaTeX document: polyglossia's main language, else the last known language among
 * babel's package options (and the class options babel reads), else undefined.
 */
export function detectLanguage(source: string): string | undefined {
  const text = source.replace(/(^|[^\\])%.*$/gm, '$1')
  const poly = /\\set(?:main|default)language\s*(?:\[([^\]]*)\])?\s*\{([^}]*)\}/.exec(text)
  if (poly) {
    const variant = /variant\s*=\s*([A-Za-z]+)/.exec(poly[1] ?? '')?.[1]
    const tag = (variant && languageTag(variant)) || languageTag(poly[2])
    if (tag) return tag
  }
  let found: string | undefined
  let main: string | undefined
  const known = (opts: string) => {
    for (const o of opts.split(',')) {
      const isMain = /^\s*main\s*=/.test(o)
      const tag = languageTag(o.replace(/^\s*(?:main\s*=)?/, ''))
      if (!tag) continue
      found = tag
      if (isMain) main = tag // babel's explicit main= wins over option order
    }
  }
  const babel = /\\usepackage\s*(?:\[([^\]]*)\])?\s*\{[^}]*\bbabel\b[^}]*\}/.exec(text)
  if (babel) {
    const cls = /\\documentclass\s*\[([^\]]*)\]/.exec(text)
    if (cls) known(cls[1]) // class options are global; babel's own options win by coming last
    known(babel[1] ?? '')
  }
  return main ?? found
}

/** Languages offered for a per-project override; native names, never translated. */
export const spellLanguages: { tag: string; name: string }[] = [
  { tag: 'en', name: 'English' },
  { tag: 'en-GB', name: 'English (UK)' },
  { tag: 'en-US', name: 'English (US)' },
  { tag: 'es', name: 'Español' },
  { tag: 'fr', name: 'Français' },
  { tag: 'de', name: 'Deutsch' },
  { tag: 'it', name: 'Italiano' },
  { tag: 'pt', name: 'Português' },
  { tag: 'pt-BR', name: 'Português (Brasil)' },
  { tag: 'ca', name: 'Català' },
  { tag: 'nl', name: 'Nederlands' },
]

/** The language to spellcheck in: the project's override, else the document's, else the interface's, else English. */
export function resolveSpellLanguage(override: string, detected: string | undefined, ui: string): string {
  return override || detected || ui || 'en'
}
