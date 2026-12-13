// Run with: node --test web/src/lib/pdfjs-safari16.test.ts
// The Mac app runs on the system WebKit, from macOS 13 (Safari 16.4). pdf.js's legacy build still
// calls built-ins that WebKit only has from Safari 17.4: without Promise.withResolvers no PDF
// loaded, and without ArrayBuffer.prototype.transferToFixedLength the worker dropped the error and
// every page came out blank. This file deletes what Safari 16.4 lacks, loads lib/pdfjs-polyfills
// as the viewer and its worker do, and reads a real page (testdata/xetex-page.pdf, from
// xetex-page.tex with Tectonic: embedded fonts, as every compiled PDF has).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const missing: [object, string][] = [
  [Promise, 'withResolvers'],
  [Promise, 'try'],
  [ArrayBuffer.prototype, 'transfer'],
  [ArrayBuffer.prototype, 'transferToFixedLength'],
  [Map, 'groupBy'],
  [Object, 'groupBy'],
  [Array, 'fromAsync'],
  [Set.prototype, 'union'],
  [Set.prototype, 'intersection'],
  [Set.prototype, 'difference'],
  [Set.prototype, 'symmetricDifference'],
  [Set.prototype, 'isSubsetOf'],
  [Set.prototype, 'isSupersetOf'],
  [Set.prototype, 'isDisjointFrom'],
  [RegExp, 'escape'],
  [Math, 'sumPrecise'],
  [Math, 'f16round'],
  [globalThis, 'Float16Array'],
  [globalThis, 'Iterator'],
  [Uint8Array.prototype, 'toHex'],
  [Uint8Array.prototype, 'toBase64'],
  [Uint8Array.prototype, 'setFromHex'],
  [Uint8Array.prototype, 'setFromBase64'],
  [Uint8Array, 'fromHex'],
  [Uint8Array, 'fromBase64'],
  [Map.prototype, 'getOrInsert'],
  [Map.prototype, 'getOrInsertComputed'],
  [Error, 'isError'],
]
for (const [owner, name] of missing) delete (owner as Record<string, unknown>)[name]
const iteratorProto = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]())) as Record<string, unknown>
for (const name of [
  'map',
  'filter',
  'take',
  'drop',
  'flatMap',
  'reduce',
  'toArray',
  'forEach',
  'some',
  'every',
  'find',
])
  delete iteratorProto[name]

test('with the polyfills, pdf.js reads a compiled page where Safari 16.4 lacks newer built-ins', async () => {
  await import('./pdfjs-polyfills.ts')
  const warnings: string[] = []
  const log = console.log
  console.log = (...args: unknown[]) => void warnings.push(args.join(' ')) // pdf.js warns through console.log
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href
  const data = new Uint8Array(readFileSync(new URL('./testdata/xetex-page.pdf', import.meta.url)))
  const task = pdfjs.getDocument({ data, verbosity: 1 })
  try {
    const page = await (await task.promise).getPage(1)
    // Without transferToFixedLength the worker stops at the first font: 6 operations, no text drawn.
    const ops = await page.getOperatorList()
    assert.ok(ops.fnArray.length >= 20, `only ${ops.fnArray.length} drawing operations`)
    const text = (await page.getTextContent()).items.map((item) => ('str' in item ? item.str : '')).join('')
    assert.match(text, /Refract renders this page on older WebKit/)
    assert.deepEqual(
      warnings.filter((w) => !w.includes('standardFontDataUrl')),
      [],
    )
  } finally {
    console.log = log
    await task.destroy()
  }
})
