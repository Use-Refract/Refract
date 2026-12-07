// Project-wide search: pure logic, run in a Web Worker (search.worker.ts) and tested with node.

export type SearchOptions = { query: string; caseSensitive: boolean; wholeWord: boolean; regex: boolean }

export type SearchMatch = {
  path: string
  /** 1-based line. */
  line: number
  /** 0-based UTF-16 offset in the line (what the editor uses). */
  col: number
  /** UTF-16 length of the match in the line. */
  length: number
  /** The line, trimmed around the match. */
  preview: string
  /** Where the match starts in `preview`, and how much of it is shown. */
  at: number
  shown: number
}

export type SearchResult = {
  matches: SearchMatch[]
  /** Matches found beyond the cap (not listed). */
  more: number
  /** Matches per file, for files with at least one, in listing order. */
  counts: { path: string; count: number }[]
  /** A message when the query can't be used (an invalid regular expression). */
  error?: string
  /** The search was stopped for taking too long (`error` holds the message): not an invalid pattern. */
  timeout?: boolean
}

export const emptyResult: SearchResult = { matches: [], more: 0, counts: [] }
export const MAX_MATCHES = 2000
const PREVIEW_BEFORE = 12
const PREVIEW_MAX = 160

const wordChar = /[\p{L}\p{N}_]/u

function isWordAt(text: string, index: number, before: boolean): boolean {
  if (index < 0 || index >= text.length) return false
  let i = index
  if (before && i > 0) {
    const low = text.charCodeAt(i)
    const high = text.charCodeAt(i - 1)
    if (low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff) i -= 1
  }
  const cp = String.fromCodePoint(text.codePointAt(i)!)
  return wordChar.test(cp)
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A usable matcher, null for an empty query, or the error of an invalid pattern. */
export function compileQuery(o: SearchOptions): { re: RegExp } | { error: string } | null {
  if (!o.query) return null
  try {
    return { re: new RegExp(o.regex ? o.query : escapeRegex(o.query), o.caseSensitive ? 'g' : 'gi') }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    return { error: msg.replace(/^Invalid regular expression:\s*/i, '').replace(/^\/.*\/[a-z]*:\s*/s, '') }
  }
}

/** Line start offsets; a line ends at \n, \r\n or a lone \r (as the editor counts them). */
function lineStarts(text: string): number[] {
  const starts = [0]
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c === 10) starts.push(i + 1)
    else if (c === 13) {
      if (text.charCodeAt(i + 1) === 10) i++
      starts.push(i + 1)
    }
  }
  return starts
}

/** End of each line (the offset of its terminator, or the text length), parallel to `lineStarts`. */
function lineEnds(text: string, starts: number[]): number[] {
  const ends: number[] = []
  for (let i = 0; i < starts.length; i++) {
    if (i + 1 === starts.length) ends.push(text.length)
    else {
      let e = starts[i + 1] - 1 // the terminator: \n, or \r of \r\n / lone \r
      if (text.charCodeAt(e) === 10 && e > starts[i] && text.charCodeAt(e - 1) === 13) e--
      ends.push(e)
    }
  }
  return ends
}

/** The line around a match: leading blanks dropped, long lines cut with an ellipsis. */
export function makePreview(line: string, col: number, length: number): { preview: string; at: number; shown: number } {
  let blank = 0
  while (blank < col && (line[blank] === ' ' || line[blank] === '\t')) blank++
  const from = col - blank > PREVIEW_BEFORE ? col - PREVIEW_BEFORE : blank
  const to = Math.min(line.length, from + PREVIEW_MAX)
  const head = from > blank ? '…' : ''
  const body = line.slice(from, to).replace(/\t/g, ' ')
  return {
    preview: head + body + (to < line.length ? '…' : ''),
    at: head.length + (col - from),
    shown: Math.min(length, body.length - (col - from)),
  }
}

/** Calls `found` for each match of one file, in position order. */
function scan(
  path: string,
  text: string,
  re: RegExp,
  wholeWord: boolean,
  /** Called per match; `build` makes the match with its preview, only when it is going to be listed. */
  found: (build: () => SearchMatch) => void,
): void {
  re.lastIndex = 0
  const starts = lineStarts(text)
  const ends = lineEnds(text, starts)
  let li = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(text))) {
    const index = m.index
    const len = m[0].length
    if (len === 0) {
      re.lastIndex = index + 1
      continue
    }
    if (wholeWord && (isWordAt(text, index - 1, true) || isWordAt(text, index + len, false))) {
      re.lastIndex = index + 1
      continue
    }
    while (li + 1 < starts.length && starts[li + 1] <= index) li++
    const line = li
    found(() => {
      const start = starts[line]
      const end = ends[line]
      const col = index - start
      // A match spanning lines (a regex with \n) is cut at the end of its first line.
      const length = Math.min(len, end - index)
      const p = makePreview(text.slice(start, end), col, length)
      return { path, line: line + 1, col, length, ...p }
    })
  }
}

/** Listing order: the main file first, then by path. */
export function sortPaths(paths: Iterable<string>, mainFile?: string): string[] {
  return [...paths].sort((a, b) => {
    if (a === mainFile) return b === mainFile ? 0 : -1
    if (b === mainFile) return 1
    return a < b ? -1 : a > b ? 1 : 0
  })
}

export function searchFiles(
  files: ReadonlyMap<string, string>,
  options: SearchOptions,
  mainFile?: string,
  limit = MAX_MATCHES,
): SearchResult {
  const q = compileQuery(options)
  if (!q) return emptyResult
  if ('error' in q) return { ...emptyResult, error: q.error }
  const out: SearchResult = { matches: [], more: 0, counts: [] }
  for (const path of sortPaths(files.keys(), mainFile)) {
    let count = 0
    scan(path, files.get(path)!, q.re, options.wholeWord, (build) => {
      count++
      if (out.matches.length < limit) out.matches.push(build())
      else out.more++
    })
    if (count) out.counts.push({ path, count })
  }
  return out
}

/** What the worker holds: fetched files, and the open editor buffers that override them. */
export class SearchIndex {
  private files = new Map<string, string>()
  private buffers = new Map<string, string>()

  set(path: string, text: string) {
    this.files.set(path, text)
  }
  delete(path: string) {
    this.files.delete(path)
  }
  /** Replaces the set of open buffers: `changed` carries new text, `open` lists all that are open. */
  setBuffers(changed: Record<string, string>, open: string[]) {
    for (const p of this.buffers.keys()) if (!open.includes(p)) this.buffers.delete(p)
    for (const [p, text] of Object.entries(changed)) this.buffers.set(p, text)
  }
  clear() {
    this.files.clear()
    this.buffers.clear()
  }
  search(options: SearchOptions, mainFile?: string, limit?: number): SearchResult {
    const all = new Map(this.files)
    for (const [p, text] of this.buffers) all.set(p, text)
    return searchFiles(all, options, mainFile, limit)
  }
}

export type WorkerRequest =
  | { type: 'set'; path: string; text: string }
  | { type: 'delete'; path: string }
  | { type: 'buffers'; changed: Record<string, string>; open: string[] }
  | { type: 'clear' }
  | { type: 'search'; id: number; options: SearchOptions; mainFile?: string }

export type WorkerResponse = { type: 'result'; id: number; result: SearchResult }

/**
 * Searches sent to the worker and not yet answered, in the order it runs them. Only the first
 * is running: when it takes too long, that is the one to blame, not the latest asked.
 */
export class PendingSearches {
  private list: { id: number; key: string }[] = []

  sent(id: number, key: string) {
    this.list.push({ id, key })
  }
  /** The worker answers in order: an answer for `id` also settles any before it. */
  answered(id: number) {
    this.list = this.list.filter((p) => p.id > id)
  }
  /** The search the worker is running now. */
  running(): { id: number; key: string } | undefined {
    return this.list[0]
  }
  clear() {
    this.list = []
  }
}
