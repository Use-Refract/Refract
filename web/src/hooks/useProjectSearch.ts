import { useCallback, useEffect, useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import type { FileEntry } from '@/api'
import {
  emptyResult,
  PendingSearches,
  type SearchOptions,
  type SearchResult,
  type WorkerRequest,
  type WorkerResponse,
} from '@/lib/search'

/** Files over this size are not searched (and are counted as skipped). */
export const MAX_FILE_BYTES = 2 * 1024 * 1024
const TYPING_DELAY = 150 // ms
const PARALLEL = 6
// A search that runs longer is stopped (a regular expression that backtracks without end would hold the worker).
const SEARCH_LIMIT = 3000 // ms
// Never downloaded: they are not text, so they are not "skipped" either.
const binaryExt =
  /\.(png|jpe?g|gif|webp|bmp|tiff?|ico|pdf|eps|ps|dvi|zip|gz|tgz|tar|xz|bz2|7z|otf|ttf|woff2?|mp[34]|mov|avi|docx?|xlsx?|pptx?)$/i

export type SearchStatus = { loading: boolean; loaded: number; total: number; skipped: number }

type Source = {
  files: FileEntry[]
  mainFile?: string
  /** Text of a file (null when it is not text); `fresh` bypasses what was read before. */
  readText: (path: string, fresh: boolean) => Promise<string | null>
  /** Text of the open editor buffers, unsaved edits included. */
  buffers: () => Map<string, string>
}

const version = (f: FileEntry) => `${f.mtime}:${f.size}`

/**
 * Project-wide search in a Web Worker. Nothing is loaded until `enabled` (the panel was
 * opened once). Files are fetched again when the file list shows them changed, or when
 * `invalidate` says something rewrote them (assistant, restore, pull).
 */
export function useProjectSearch(enabled: boolean, source: Source) {
  const [options, setOptions] = useState<SearchOptions>({
    query: '',
    caseSensitive: false,
    wholeWord: false,
    regex: false,
  })
  const [result, setResult] = useState<SearchResult>(emptyResult)
  const [status, setStatus] = useState<SearchStatus>({ loading: false, loaded: 0, total: 0, skipped: 0 })
  const [syncTick, setSyncTick] = useState(0) // files to re-read
  const [searchTick, setSearchTick] = useState(0) // index changed: search again
  const src = useRef(source)
  src.current = source

  const worker = useRef<Worker | null>(null)
  const post = useCallback((m: WorkerRequest) => worker.current?.postMessage(m), [])
  const versions = useRef(new Map<string, string>()) // what the worker holds, per path
  const stale = useRef(new Set<string>())
  const sentBuffers = useRef(new Map<string, string>())
  const latest = useRef(0) // id of the last search asked
  const run = useRef(0)
  const [generation, setGeneration] = useState(0) // bumped to replace a worker stuck on a search
  const watchdog = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const timedOut = useRef<string | null>(null) // the query that was stopped: not run again until it changes
  const pending = useRef(new PendingSearches()) // asked and not answered, in the order the worker runs them
  const latestKey = useRef('') // the query asked last

  // The worker runs searches one after another: the first unanswered one is the one running, and the
  // one to stop when it takes too long. The worker is replaced and the latest query runs on the new one.
  const arm = useCallback(() => {
    clearTimeout(watchdog.current)
    if (!pending.current.running()) return
    watchdog.current = setTimeout(() => {
      const stalled = pending.current.running()
      if (!stalled) return
      pending.current.clear()
      timedOut.current = stalled.key
      if (latestKey.current === stalled.key)
        setResult({ ...emptyResult, error: t('This search took too long and was stopped.'), timeout: true })
      setGeneration((n) => n + 1)
    }, SEARCH_LIMIT)
  }, [])

  useEffect(() => {
    if (!enabled) return
    const w = new Worker(new URL('../lib/search.worker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<WorkerResponse>) => {
      if (e.data.type !== 'result') return
      pending.current.answered(e.data.id)
      arm() // what is queued next starts running now
      if (e.data.id === latest.current) setResult(e.data.result)
    }
    worker.current = w
    const held = versions.current
    const sent = sentBuffers.current
    setSyncTick((n) => n + 1)
    return () => {
      clearTimeout(watchdog.current)
      pending.current.clear()
      w.terminate()
      worker.current = null
      held.clear()
      sent.clear()
    }
  }, [enabled, generation, arm])

  const files = source.files
  useEffect(() => {
    if (!enabled || !worker.current) return
    const mine = ++run.current
    const text = files.filter((f) => !f.dir && !binaryExt.test(f.path))
    const want = text.filter((f) => f.size <= MAX_FILE_BYTES)
    const names = new Set(want.map((f) => f.path))
    let removed = false
    for (const p of versions.current.keys()) {
      if (names.has(p)) continue
      versions.current.delete(p)
      post({ type: 'delete', path: p })
      removed = true
    }
    if (removed) setSearchTick((n) => n + 1)
    const todo = want.filter((f) => versions.current.get(f.path) !== version(f) || stale.current.has(f.path))
    const skipped = text.length - want.length
    if (!todo.length) {
      setStatus({ loading: false, loaded: want.length, total: want.length, skipped })
      return
    }
    let next = 0
    let done = want.length - todo.length
    setStatus({ loading: true, loaded: done, total: want.length, skipped })
    const worker1 = async () => {
      while (next < todo.length && mine === run.current) {
        const f = todo[next++]
        // A file the worker already holds, read again because it changed: the cached copy is older than the list.
        const fresh = stale.current.has(f.path) || versions.current.has(f.path)
        let content: string | null = null
        try {
          content = await src.current.readText(f.path, fresh)
        } catch {
          content = null
        }
        if (mine !== run.current) return
        stale.current.delete(f.path)
        versions.current.set(f.path, version(f))
        if (content !== null) post({ type: 'set', path: f.path, text: content })
        else post({ type: 'delete', path: f.path })
        done++
        setStatus({ loading: done < want.length, loaded: done, total: want.length, skipped })
        setSearchTick((n) => n + 1)
      }
    }
    for (let i = 0; i < Math.min(PARALLEL, todo.length); i++) void worker1()
  }, [enabled, files, syncTick, post])

  const { query, caseSensitive, wholeWord, regex } = options
  const mainFile = source.mainFile
  useEffect(() => {
    if (!enabled || !worker.current) return
    const id = ++latest.current
    if (!query) {
      setResult(emptyResult)
      return
    }
    const key = JSON.stringify([query, caseSensitive, wholeWord, regex, mainFile])
    latestKey.current = key
    if (key === timedOut.current) return // its message stays until the query changes
    timedOut.current = null
    const timer = setTimeout(() => {
      const open = src.current.buffers()
      const changed: Record<string, string> = {}
      for (const [p, text] of open) if (sentBuffers.current.get(p) !== text) changed[p] = text
      sentBuffers.current = open
      post({ type: 'buffers', changed, open: [...open.keys()] })
      post({ type: 'search', id, options: { query, caseSensitive, wholeWord, regex }, mainFile })
      const idle = !pending.current.running()
      pending.current.sent(id, key)
      if (idle) arm()
    }, TYPING_DELAY)
    return () => clearTimeout(timer)
  }, [enabled, query, caseSensitive, wholeWord, regex, mainFile, searchTick, generation, post, arm])

  /** Something rewrote these files (all of them without `paths`): read them again. */
  const invalidate = useCallback((paths?: string[]) => {
    if (!paths) for (const p of versions.current.keys()) stale.current.add(p)
    else for (const p of paths) stale.current.add(p)
    setSyncTick((n) => n + 1)
  }, [])

  /** A file was saved: the index takes what was saved. */
  const saved = useCallback(
    (path: string, text: string) => {
      if (!worker.current) return
      post({ type: 'set', path, text })
      versions.current.delete(path) // its mtime is new: the next list change reads it again
      setSearchTick((n) => n + 1)
    },
    [post],
  )

  const set = (o: Partial<SearchOptions>) => setOptions((prev) => ({ ...prev, ...o }))
  return { options, set, result, status, invalidate, saved }
}
