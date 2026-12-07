// Run with: node --test web/src/lib/search.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compileQuery, makePreview, PendingSearches, SearchIndex, searchFiles, type SearchOptions } from './search.ts'

const opts = (query: string, o: Partial<SearchOptions> = {}): SearchOptions => ({
  query,
  caseSensitive: false,
  wholeWord: false,
  regex: false,
  ...o,
})
const files = (o: Record<string, string>) => new Map(Object.entries(o))
const spots = (r: ReturnType<typeof searchFiles>) => r.matches.map((m) => `${m.path}:${m.line}:${m.col}`)

test('plain search ignores case and treats the query literally', () => {
  const r = searchFiles(files({ 'a.tex': 'Foo foo\nF.o (x)\n' }), opts('foo'))
  assert.deepEqual(spots(r), ['a.tex:1:0', 'a.tex:1:4'])
  assert.deepEqual(spots(searchFiles(files({ 'a.tex': 'F.o fxo' }), opts('f.o'))), ['a.tex:1:0'])
  assert.deepEqual(spots(searchFiles(files({ 'a.tex': 'g(x) g[x]' }), opts('g(x)'))), ['a.tex:1:0'])
})

test('match case', () => {
  const r = searchFiles(files({ 'a.tex': 'Foo foo' }), opts('Foo', { caseSensitive: true }))
  assert.deepEqual(spots(r), ['a.tex:1:0'])
})

test('whole word: letters, digits, underscore and accented letters are word characters', () => {
  const text = 'cat concat cats cat_1 cat1 cat, \\cat{x}'
  assert.deepEqual(
    searchFiles(files({ 'a.tex': text }), opts('cat', { wholeWord: true })).matches.map((m) => m.col),
    [0, 27, 33],
  )
  assert.deepEqual(spots(searchFiles(files({ 'a.tex': 'cafés café' }), opts('café', { wholeWord: true }))), [
    'a.tex:1:6',
  ])
  assert.equal(searchFiles(files({ 'a.tex': 'éa a' }), opts('a', { wholeWord: true })).matches.length, 1)
})

test('regex, with case and whole word', () => {
  const f = files({ 'a.tex': 'ab12 AB3 abc' })
  assert.deepEqual(spots(searchFiles(f, opts('ab\\d+', { regex: true }))), ['a.tex:1:0', 'a.tex:1:5'])
  assert.deepEqual(spots(searchFiles(f, opts('ab\\d+', { regex: true, caseSensitive: true }))), ['a.tex:1:0'])
  assert.deepEqual(spots(searchFiles(f, opts('ab\\d', { regex: true, wholeWord: true }))), ['a.tex:1:5'])
  assert.deepEqual(spots(searchFiles(f, opts('ab\\w', { regex: true }))), ['a.tex:1:0', 'a.tex:1:5', 'a.tex:1:9'])
})

test('an invalid regex is a message, not a throw', () => {
  const r = searchFiles(files({ 'a.tex': 'x' }), opts('(', { regex: true }))
  assert.ok(r.error && r.error.length > 0)
  assert.equal(r.matches.length, 0)
  assert.ok(!r.error.startsWith('/'), r.error)
  assert.ok('error' in compileQuery(opts('[a', { regex: true }))!)
  assert.equal(compileQuery(opts('(')) !== null && !('error' in compileQuery(opts('('))!), true) // plain: literal
})

test('an empty query and empty matches find nothing', () => {
  assert.equal(searchFiles(files({ 'a.tex': 'abc' }), opts('')).matches.length, 0)
  assert.equal(searchFiles(files({ 'a.tex': 'abc' }), opts('x*', { regex: true })).matches.length, 0)
})

test('lines count LF, CRLF and CR; columns are per line', () => {
  const r = searchFiles(files({ 'a.tex': 'one\r\ntwo x\r\nx\rx\nend x' }), opts('x'))
  assert.deepEqual(spots(r), ['a.tex:2:4', 'a.tex:3:0', 'a.tex:4:0', 'a.tex:5:4'])
  assert.ok(r.matches.every((m) => !m.preview.includes('\r')))
  assert.equal(r.matches[0].preview, 'two x')
})

test('unicode: columns are UTF-16 offsets, astral characters count two', () => {
  const r = searchFiles(files({ 'a.tex': '😀 日本語 😀x ñandú' }), opts('x'))
  assert.deepEqual(spots(r), ['a.tex:1:9'])
  assert.deepEqual(spots(searchFiles(files({ 'a.tex': 'ÑANDÚ' }), opts('ñandú'))), ['a.tex:1:0'])
  assert.deepEqual(spots(searchFiles(files({ 'a.tex': '😀a' }), opts('a', { wholeWord: true }))), ['a.tex:1:2'])
})

test('order: main file first, then paths, then position', () => {
  const r = searchFiles(files({ 'z.tex': 'x', 'a/b.tex': 'x x', 'main.tex': 'x', 'a.tex': 'x' }), opts('x'), 'main.tex')
  assert.deepEqual(spots(r), ['main.tex:1:0', 'a.tex:1:0', 'a/b.tex:1:0', 'a/b.tex:1:2', 'z.tex:1:0'])
  assert.deepEqual(r.counts, [
    { path: 'main.tex', count: 1 },
    { path: 'a.tex', count: 1 },
    { path: 'a/b.tex', count: 2 },
    { path: 'z.tex', count: 1 },
  ])
})

test('the cap keeps the first matches and counts the rest', () => {
  const r = searchFiles(files({ 'a.tex': 'x\n'.repeat(10), 'b.tex': 'x\n'.repeat(5) }), opts('x'), undefined, 12)
  assert.equal(r.matches.length, 12)
  assert.equal(r.more, 3)
  assert.deepEqual(r.counts, [
    { path: 'a.tex', count: 10 },
    { path: 'b.tex', count: 5 },
  ])
})

test('a match spanning lines is cut at the end of its line', () => {
  const r = searchFiles(files({ 'a.tex': 'ab\ncd' }), opts('b\\nc', { regex: true }))
  assert.equal(r.matches.length, 1)
  assert.equal(r.matches[0].length, 1)
})

test('preview: trimmed around the match, match position kept', () => {
  assert.deepEqual(makePreview('    hello world', 4, 5), { preview: 'hello world', at: 0, shown: 5 })
  const long = 'a'.repeat(100) + 'NEEDLE' + 'b'.repeat(300)
  const p = makePreview(long, 100, 6)
  assert.ok(p.preview.startsWith('…') && p.preview.endsWith('…'))
  assert.equal(p.preview.slice(p.at, p.at + p.shown), 'NEEDLE')
  assert.ok(p.preview.length <= 165)
  const r = searchFiles(files({ 'a.tex': long }), opts('needle'))
  assert.equal(r.matches[0].preview.slice(r.matches[0].at, r.matches[0].at + r.matches[0].shown), 'NEEDLE')
})

test('the index lets open buffers override fetched files', () => {
  const ix = new SearchIndex()
  ix.set('a.tex', 'old text')
  ix.set('b.tex', 'old')
  assert.equal(ix.search(opts('new')).matches.length, 0)
  ix.setBuffers({ 'a.tex': 'new text' }, ['a.tex'])
  assert.deepEqual(spots(ix.search(opts('new'))), ['a.tex:1:0'])
  assert.equal(ix.search(opts('old')).matches.length, 1) // only b.tex now
  ix.setBuffers({}, []) // tab closed
  assert.equal(ix.search(opts('new')).matches.length, 0)
  ix.delete('b.tex')
  assert.equal(ix.search(opts('old')).matches.length, 1)
})

test('a single huge line with many matches is scanned in linear time', () => {
  const text = 'ab '.repeat(40_000) // 120 KB, 40k matches on one line
  const started = performance.now()
  const r = searchFiles(new Map([['a.tex', text]]), opts('ab'))
  const ms = performance.now() - started
  assert.equal(r.matches.length, 2000)
  assert.equal(r.more, 38_000)
  assert.equal(r.counts[0].count, 40_000)
  assert.ok(ms < 500, `took ${ms} ms`)
  const m = r.matches[1999]
  assert.equal(text.slice(m.col, m.col + m.length), 'ab')
})

test('lines ending in \\n, \\r\\n and lone \\r give the right previews', () => {
  const r = searchFiles(new Map([['a.tex', 'one x\r\ntwo x\rthree x\nfour x']]), opts('x'))
  assert.deepEqual(
    r.matches.map((m) => [m.line, m.preview]),
    [
      [1, 'one x'],
      [2, 'two x'],
      [3, 'three x'],
      [4, 'four x'],
    ],
  )
})

test('pending searches: the first unanswered one is the one running', () => {
  const p = new PendingSearches()
  p.sent(1, 'a')
  p.sent(2, 'b')
  assert.equal(p.running()?.key, 'a')
  p.answered(1)
  assert.equal(p.running()?.key, 'b')
  p.answered(2)
  assert.equal(p.running(), undefined)
  p.sent(3, 'c')
  p.sent(4, 'd')
  p.answered(4) // an answer settles those before it too
  assert.equal(p.running(), undefined)
  p.sent(5, 'e')
  p.clear()
  assert.equal(p.running(), undefined)
})
