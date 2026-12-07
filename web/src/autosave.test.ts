// Run with: node --test web/src/autosave.test.ts (Node ≥ 22.18 strips the types).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Autosaver, SaveConflict } from './autosave.ts'

// A fake server whose saves complete in a controllable order.
function fakeDisk() {
  const disk = new Map<string, string>()
  const queue: { path: string; content: string; resolve: () => void; reject: (e: Error) => void }[] = []
  const save = (path: string, content: string) =>
    new Promise<void>((resolve, reject) => {
      queue.push({
        path,
        content,
        resolve: () => {
          disk.set(path, content)
          resolve()
        },
        reject,
      })
    })
  // Completes queued saves (newest first when asked to, to provoke reordering).
  const settle = async (order: 'fifo' | 'lifo' = 'fifo') => {
    while (queue.length) {
      const s = order === 'fifo' ? queue.shift()! : queue.pop()!
      s.resolve()
      await new Promise((r) => setImmediate(r))
    }
  }
  return { disk, queue, save, settle }
}

const tick = () => new Promise((r) => setImmediate(r))

test('fast tab switching loses nothing and never saves stale content last', async () => {
  const d = fakeDisk()
  const a = new Autosaver(d.save, { delay: 1_000_000 })
  // Typing in a.tex, switch to b.tex (flush a), type, switch back and keep typing.
  a.change('a.tex', 'a1')
  const f1 = a.flush('a.tex')
  a.change('b.tex', 'b1')
  const f2 = a.flush('b.tex')
  a.change('a.tex', 'a2') // while a1 is still in flight
  const f3 = a.flush('a.tex')
  a.change('a.tex', 'a3')
  const f4 = a.flushAll()
  await tick()
  // Only one save per file may be in flight: a2 waits for a1.
  assert.equal(d.queue.filter((s) => s.path === 'a.tex').length, 1)
  await d.settle('lifo')
  await Promise.all([f1, f2, f3, f4])
  await d.settle()
  assert.equal(d.disk.get('a.tex'), 'a3')
  assert.equal(d.disk.get('b.tex'), 'b1')
  assert.equal(a.isDirty(), false)
  assert.equal(a.status('a.tex'), 'saved')
})

test('debounce saves only the latest content', async () => {
  const d = fakeDisk()
  const a = new Autosaver(d.save, { delay: 5 })
  for (const c of ['x', 'xy', 'xyz']) a.change('m.tex', c)
  assert.equal(a.status('m.tex'), 'dirty')
  await new Promise((r) => setTimeout(r, 20))
  assert.deepEqual(
    d.queue.map((s) => s.content),
    ['xyz'],
  )
  await d.settle()
  assert.equal(d.disk.get('m.tex'), 'xyz')
})

test('a failed save keeps the content and retries', async () => {
  const d = fakeDisk()
  const statuses: string[] = []
  const a = new Autosaver(d.save, { delay: 1_000_000, retryDelay: 5, onStatus: (_, s) => statuses.push(s) })
  a.change('m.tex', 'keep me')
  const f = a.flush('m.tex')
  await tick()
  d.queue.shift()!.reject(new Error('network'))
  await f
  assert.equal(a.status('m.tex'), 'error')
  assert.equal(a.isDirty('m.tex'), true)
  await new Promise((r) => setTimeout(r, 20)) // retry fires
  await d.settle()
  assert.equal(d.disk.get('m.tex'), 'keep me')
  assert.equal(a.status('m.tex'), 'saved')
  assert.deepEqual(statuses, ['dirty', 'saving', 'error', 'saving', 'saved'])
})

test('rename carries pending content to the new path; drop discards it', async () => {
  const d = fakeDisk()
  const a = new Autosaver(d.save, { delay: 1_000_000 })
  a.change('old.tex', 'content')
  a.rename('old.tex', 'new.tex')
  a.change('gone.tex', 'x')
  a.drop('gone.tex')
  const f = a.flushAll()
  await tick()
  await d.settle()
  await f
  assert.equal(d.disk.get('new.tex'), 'content')
  assert.equal(d.disk.has('old.tex'), false)
  assert.equal(d.disk.has('gone.tex'), false)
})

test('nothing is saved while paused', async () => {
  const d = fakeDisk()
  const a = new Autosaver(d.save, { delay: 5 })
  a.change('m.tex', 'one')
  a.pause()
  a.change('m.tex', 'two')
  await a.flush('m.tex')
  await a.flushAll()
  await new Promise((r) => setTimeout(r, 25))
  assert.equal(d.queue.length, 0)
  assert.equal(a.isPaused, true)
  assert.equal(a.isDirty(), true)
  assert.equal(a.status('m.tex'), 'dirty')
})

test('a save that fails after pause() is dirty, not retried', async () => {
  const d = fakeDisk()
  const statuses: string[] = []
  const a = new Autosaver(d.save, { delay: 1_000_000, retryDelay: 5, onStatus: (_, s) => statuses.push(s) })
  a.change('m.tex', 'keep me')
  const f = a.flush('m.tex')
  await tick()
  a.pause()
  d.queue.shift()!.reject(new Error('404'))
  await f
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(d.queue.length, 0, 'no retry')
  assert.equal(a.status('m.tex'), 'dirty')
  assert.equal(statuses.includes('error'), false)
  assert.deepEqual(a.unsaved(), [['m.tex', 'keep me']])
})

test('resume saves the latest pending content of every file', async () => {
  const d = fakeDisk()
  const a = new Autosaver(d.save, { delay: 1_000_000 })
  a.pause()
  a.change('a.tex', 'a1')
  a.change('a.tex', 'a2')
  a.change('b.tex', 'b1')
  const r = a.resume()
  await tick()
  await d.settle()
  await r
  assert.equal(d.disk.get('a.tex'), 'a2')
  assert.equal(d.disk.get('b.tex'), 'b1')
  assert.equal(a.isPaused, false)
  assert.equal(a.isDirty(), false)
  a.change('a.tex', 'a3') // saving works again
  assert.equal(a.status('a.tex'), 'dirty')
  a.pause() // clears the timer so the test can end
})

test('unsaved lists what is pending', async () => {
  const d = fakeDisk()
  const a = new Autosaver(d.save, { delay: 1_000_000 })
  assert.deepEqual(a.unsaved(), [])
  a.change('a.tex', 'a1')
  a.change('b.tex', 'b1')
  assert.deepEqual(a.unsaved(), [
    ['a.tex', 'a1'],
    ['b.tex', 'b1'],
  ])
  const f = a.flush('a.tex')
  await tick()
  await d.settle()
  await f
  assert.deepEqual(a.unsaved(), [['b.tex', 'b1']])
  a.pause()
})

test('a refused save (file changed elsewhere) is final: no retry, text kept, nothing saved until chosen', async () => {
  let calls = 0
  let conflict = true
  const saved: string[] = []
  const status: string[] = []
  const a = new Autosaver(
    async (_p, c) => {
      calls++
      if (conflict) throw new SaveConflict('"x"')
      saved.push(c)
    },
    { delay: 1, retryDelay: 5, onStatus: (_p, s) => status.push(s) },
  )
  a.change('a.tex', 'mine')
  await a.flush('a.tex')
  assert.equal(a.status('a.tex'), 'conflict')
  assert.ok(a.hasConflict('a.tex'))
  await new Promise((r) => setTimeout(r, 40)) // well past the retry delay
  assert.equal(calls, 1)
  // More typing is kept, not scheduled.
  a.change('a.tex', 'mine more')
  await new Promise((r) => setTimeout(r, 20))
  await a.flush('a.tex')
  await a.flushAll()
  assert.equal(calls, 1)
  assert.equal(a.status('a.tex'), 'conflict')
  assert.deepEqual(a.unsaved(), [['a.tex', 'mine more']])
  assert.ok(a.isDirty('a.tex'))
  // Keep mine: saves the latest text.
  conflict = false
  await a.release('a.tex')
  assert.deepEqual(saved, ['mine more'])
  assert.equal(a.status('a.tex'), 'saved')
  assert.equal(a.hasConflict('a.tex'), false)
  assert.deepEqual(status.slice(0, 3), ['dirty', 'saving', 'conflict'])
})

test('discarding a conflict drops the text and saving works again', async () => {
  const saved: string[] = []
  let refuse = true
  const a = new Autosaver(
    async (_p, c) => {
      if (refuse) throw new SaveConflict()
      saved.push(c)
    },
    { delay: 1_000_000 },
  )
  a.change('a.tex', 'mine')
  await a.flush('a.tex')
  a.discard('a.tex')
  assert.deepEqual(a.unsaved(), [])
  assert.equal(a.status('a.tex'), 'saved')
  refuse = false
  a.change('a.tex', 'new')
  await a.flush('a.tex')
  assert.deepEqual(saved, ['new'])
})

test('markConflict puts a file with unsaved text in conflict; other errors still retry', async () => {
  let calls = 0
  const a = new Autosaver(
    async () => {
      calls++
      if (calls === 1) throw new Error('network')
    },
    { delay: 1_000_000, retryDelay: 5 },
  )
  a.change('a.tex', 'x')
  await a.flush('a.tex')
  assert.equal(a.status('a.tex'), 'error')
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(calls, 2) // retried and saved
  assert.equal(a.status('a.tex'), 'saved')
  a.markConflict('a.tex') // nothing unsaved: no-op
  assert.equal(a.hasConflict('a.tex'), false)
  a.change('a.tex', 'y')
  a.markConflict('a.tex')
  assert.equal(a.status('a.tex'), 'conflict')
  await a.flushAll()
  assert.equal(calls, 2)
})

test("the ETag a save returns is sent with the next one, and Keep mine sends the conflict's", async () => {
  const sent: (string | undefined)[] = []
  let refuse = false
  const a = new Autosaver(
    async (_p, _c, etag) => {
      sent.push(etag)
      if (refuse) throw new SaveConflict('"theirs"')
      return `"v${sent.length}"`
    },
    { delay: 1_000_000 },
  )
  a.track('a.tex', '"v0"')
  a.change('a.tex', '1')
  await a.flush('a.tex')
  a.change('a.tex', '2')
  await a.flush('a.tex')
  assert.deepEqual(sent, ['"v0"', '"v1"'])
  assert.equal(a.etag('a.tex'), '"v2"')
  refuse = true
  a.change('a.tex', '3')
  await a.flush('a.tex')
  assert.equal(a.hasConflict('a.tex'), true)
  refuse = false
  await a.release('a.tex')
  assert.deepEqual(sent.slice(2), ['"v2"', '"theirs"'])
  // A file that was created here has no ETag, and a renamed one keeps its own.
  a.rename('a.tex', 'b.tex')
  assert.equal(a.etag('b.tex'), '"v4"')
  assert.equal(a.etag('a.tex'), undefined)
})

test('Keep mine after a deletion conflict saves create-only, and a recreated file is a new conflict', async () => {
  const sent: (string | undefined)[] = []
  let answer: () => string = () => {
    throw new SaveConflict('')
  }
  const a = new Autosaver(
    async (_p, _c, etag) => {
      sent.push(etag)
      return answer()
    },
    { delay: 1_000_000 },
  )
  a.track('a.tex', '"v0"')
  a.change('a.tex', 'mine')
  await a.flush('a.tex') // deleted elsewhere: refused with no ETag
  assert.equal(a.hasConflict('a.tex'), true)
  // The file came back before the person chose: the create-only save is refused again.
  answer = () => {
    throw new SaveConflict('"recreated"')
  }
  await a.release('a.tex')
  assert.deepEqual(sent, ['"v0"', ''])
  assert.equal(a.hasConflict('a.tex'), true)
  assert.equal(a.draft('a.tex'), 'mine')
  // Keep mine again replaces the version that appeared.
  answer = () => '"v2"'
  await a.release('a.tex')
  assert.deepEqual(sent.slice(2), ['"recreated"'])
  assert.equal(a.hasConflict('a.tex'), false)
  assert.equal(a.draft('a.tex'), undefined)
})
