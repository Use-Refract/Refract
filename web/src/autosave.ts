// Debounced, per-file autosave. Independent of which tab is visible: a file's
// pending content is saved even after its tab is switched away or closed.
// Saves of the same file are serialized, so an older save can never land
// after (and overwrite) a newer one.

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict'

/**
 * Thrown by a save when the file changed on the server since it was loaded.
 * It is final: the file stops saving (status 'conflict') and keeps its text
 * until release() or discard(), and nothing retries it.
 */
export class SaveConflict extends Error {
  etag: string
  constructor(etag = '') {
    super('the file changed elsewhere')
    this.etag = etag
  }
}
/** Saves content over the version with etag (undefined: unknown; '': the file must not exist) and returns the new ETag, if any. */
type SaveFn = (path: string, content: string, etag: string | undefined) => Promise<string | undefined | void>

type FileState = {
  pending?: string // latest content not yet handed to save()
  timer?: ReturnType<typeof setTimeout>
  inflight?: Promise<void>
  conflict?: boolean // changed elsewhere: nothing is saved until release() or discard()
  status: SaveStatus
  etag?: string // the version last read or saved here: a save only goes through while the file still has it
  theirs?: string // the current version of a file whose save was refused: what Keep mine replaces
}

export class Autosaver {
  private files = new Map<string, FileState>()
  private paused = false
  private save: SaveFn
  private delay: number
  private retryDelay: number
  private onStatus: (path: string, status: SaveStatus) => void

  constructor(
    save: SaveFn,
    opts: { delay?: number; retryDelay?: number; onStatus?: (path: string, status: SaveStatus) => void } = {},
  ) {
    this.save = save
    this.delay = opts.delay ?? 800
    this.retryDelay = opts.retryDelay ?? 3000
    this.onStatus = opts.onStatus ?? (() => {})
  }

  /** Records new content for path and (re)starts its debounce timer. */
  change(path: string, content: string) {
    const f = this.file(path)
    f.pending = content
    if (f.conflict) return // kept in memory; the status stays 'conflict'
    this.schedule(path, f, this.delay)
    this.set(path, f, 'dirty')
  }

  /** Saves path now if it has unsaved content; resolves when everything for it is on disk. */
  async flush(path: string): Promise<void> {
    const f = this.files.get(path)
    if (!f) return
    clearTimeout(f.timer)
    f.timer = undefined
    while (f.inflight) await f.inflight
    if (f.pending === undefined || this.paused || f.conflict) return
    const content = f.pending
    f.pending = undefined
    this.set(path, f, 'saving')
    f.inflight = this.save(path, content, f.etag)
      .then((etag) => {
        if (etag) f.etag = etag
        if (f.pending === undefined) this.set(path, f, 'saved')
      })
      .catch((e) => {
        // Keep the content unless something newer arrived meanwhile, and retry.
        if (f.pending === undefined) f.pending = content
        if (e instanceof SaveConflict) {
          f.conflict = true // final: no retry
          f.theirs = e.etag
          this.set(path, f, 'conflict')
          return
        }
        // Paused (the project can't be written): not an error to retry, just unsaved.
        this.set(path, f, this.paused ? 'dirty' : 'error')
        this.schedule(path, f, this.retryDelay)
      })
      .finally(() => {
        f.inflight = undefined
      })
    await f.inflight
  }

  /**
   * Stops saving without losing anything: pending content stays in memory, no
   * timer fires, and a failing save isn't retried. isDirty() stays true, so
   * leaving the page still warns.
   */
  pause() {
    this.paused = true
    for (const [path, f] of this.files) {
      clearTimeout(f.timer)
      f.timer = undefined
      if (f.pending !== undefined && f.status !== 'dirty') this.set(path, f, 'dirty')
    }
  }

  /** Starts saving again and saves everything that is pending. */
  resume(): Promise<void> {
    this.paused = false
    return this.flushAll()
  }

  get isPaused(): boolean {
    return this.paused
  }

  /** Records the version of path as last read from the server. */
  track(path: string, etag: string | undefined) {
    if (etag) this.file(path).etag = etag
  }

  /** The version of path saves are checked against. */
  etag(path: string): string | undefined {
    return this.files.get(path)?.etag
  }

  /** Records the server's current version of a conflicting file: the one Keep mine replaces. */
  replaces(path: string, etag: string) {
    this.file(path).theirs = etag
  }

  /** The unsaved content of path, if any. */
  draft(path: string): string | undefined {
    return this.files.get(path)?.pending
  }

  /** Whether any file waits for the person to choose after a conflict. */
  anyConflict(): boolean {
    return this.unsaved().some(([p]) => this.hasConflict(p))
  }

  /** Whether path changed elsewhere and waits for the person to choose. */
  hasConflict(path: string): boolean {
    return !!this.files.get(path)?.conflict
  }

  /** Puts a file with unsaved content in conflict, as a refused save would. */
  markConflict(path: string) {
    const f = this.files.get(path)
    if (!f || f.pending === undefined) return
    clearTimeout(f.timer)
    f.timer = undefined
    f.conflict = true
    this.set(path, f, 'conflict')
  }

  /** Keeps the person's version: saves it now (the caller has pointed save() at the current version). */
  release(path: string): Promise<void> {
    const f = this.files.get(path)
    if (!f?.conflict) return Promise.resolve()
    f.conflict = false
    if (f.theirs !== undefined) f.etag = f.theirs // '' when it was deleted: written only while it is still gone
    f.theirs = undefined
    return this.flush(path)
  }

  /** Drops the person's version in favour of what is on the server. */
  discard(path: string) {
    const f = this.files.get(path)
    if (!f) return
    clearTimeout(f.timer)
    f.timer = undefined
    f.pending = undefined
    f.conflict = false
    f.theirs = undefined
    this.set(path, f, 'saved')
  }

  /** The unsaved content, per file. */
  unsaved(): [path: string, content: string][] {
    return [...this.files].flatMap(([path, f]) =>
      f.pending === undefined ? [] : [[path, f.pending] as [string, string]],
    )
  }

  flushAll(): Promise<void> {
    return Promise.all([...this.files.keys()].map((p) => this.flush(p))).then(() => {})
  }

  isDirty(path?: string): boolean {
    const dirty = (f: FileState) => f.pending !== undefined || f.inflight !== undefined
    return path === undefined
      ? [...this.files.values()].some(dirty)
      : !!this.files.get(path) && dirty(this.files.get(path)!)
  }

  status(path: string): SaveStatus {
    return this.files.get(path)?.status ?? 'saved'
  }

  /** Follows a rename: pending content is saved under the new path. */
  rename(from: string, to: string) {
    const f = this.files.get(from)
    if (!f) return
    this.files.delete(from)
    this.files.set(to, f)
    if (f.timer) this.schedule(to, f, this.delay)
  }

  /** Forgets a deleted file without saving it. */
  drop(path: string) {
    const f = this.files.get(path)
    if (f) clearTimeout(f.timer)
    this.files.delete(path)
  }

  private file(path: string): FileState {
    let f = this.files.get(path)
    if (!f) this.files.set(path, (f = { status: 'saved' }))
    return f
  }

  private schedule(path: string, f: FileState, ms: number) {
    if (this.paused) return
    clearTimeout(f.timer)
    f.timer = setTimeout(() => {
      f.timer = undefined
      this.flush(path)
    }, ms)
  }

  private set(path: string, f: FileState, status: SaveStatus) {
    f.status = status
    this.onStatus(path, status)
  }
}
