// Run with: node --test web/src/lib/pdfjs-legacy.test.ts
// The PDF viewer must work in browsers without the newest built-ins: pdf.js's default build
// calls Uint8Array.prototype.toHex on every document (Chrome 140+, Safari 18.2+), so on an
// older browser every PDF failed with "toHex is not a function". The legacy build still calls
// Promise.withResolvers (Safari 17.4), which macOS 13's WebKit lacks: lib/pdfjs-polyfills adds it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Remove what older browsers lack, before pdf.js loads, so the test means the same on a
// Node that has them.
const proto = Uint8Array.prototype as unknown as Record<string, unknown>
for (const name of ['toHex', 'toBase64', 'setFromHex', 'setFromBase64']) delete proto[name]
for (const name of ['fromHex', 'fromBase64']) delete (Uint8Array as unknown as Record<string, unknown>)[name]
delete (Promise as unknown as Record<string, unknown>).withResolvers

// A one-page PDF with a correct cross-reference table.
function minimalPdf(): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  objects.forEach((body, i) => {
    offsets.push(pdf.length)
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (const o of offsets) pdf += `${String(o).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}

test('the app loads the polyfills, then the legacy build of pdf.js, and its own worker', () => {
  const source = readFileSync(new URL('./pdfjs.ts', import.meta.url), 'utf8')
  const polyfills = source.indexOf("import './pdfjs-polyfills'")
  const legacy = source.indexOf("from 'pdfjs-dist/legacy/build/pdf.mjs'")
  assert.ok(polyfills >= 0 && legacy > polyfills, 'the polyfills are imported before pdf.js')
  assert.match(source, /from '\.\/pdf\.worker\?worker&url'/)
  assert.doesNotMatch(source, /from 'pdfjs-dist\/build\//)
  assert.doesNotMatch(source, /import \* as pdfjs from 'pdfjs-dist'/)
  for (const user of ['../PdfViewer.tsx', './thumbnails.ts']) {
    const text = readFileSync(new URL(user, import.meta.url), 'utf8')
    assert.match(text, /import \{ pdfjs \} from '(@\/lib|\.)\/pdfjs'/)
    assert.doesNotMatch(text, /^import (?!type).*pdfjs-dist/m)
  }
  const worker = readFileSync(new URL('./pdf.worker.ts', import.meta.url), 'utf8')
  const wp = worker.indexOf("import './pdfjs-polyfills'")
  const wl = worker.indexOf("import 'pdfjs-dist/legacy/build/pdf.worker.min.mjs'")
  assert.ok(wp >= 0 && wl > wp, 'the worker loads the polyfills before pdf.js')
})

test('Promise.withResolvers polyfill', async () => {
  const { promiseWithResolvers } = await import('./pdfjs-polyfills.ts')
  const ok = promiseWithResolvers.call<PromiseConstructor, [], ReturnType<typeof promiseWithResolvers<number>>>(Promise)
  ok.resolve(3)
  assert.equal(await ok.promise, 3)
  const bad = promiseWithResolvers.call(Promise)
  bad.reject(new Error('no'))
  await assert.rejects(bad.promise, /no/)
  assert.equal(typeof (Promise as { withResolvers?: unknown }).withResolvers, 'function')
})

test('the legacy build opens a PDF without Uint8Array hex and base64 built-ins, nor Promise.withResolvers', async () => {
  await import('./pdfjs-polyfills.ts')
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  pdfjs.GlobalWorkerOptions.workerSrc = new URL(import.meta.resolve('pdfjs-dist/legacy/build/pdf.worker.mjs')).href
  const task = pdfjs.getDocument({ data: minimalPdf(), verbosity: 0 })
  try {
    const doc = await task.promise
    assert.equal(doc.numPages, 1)
    assert.match(doc.fingerprints[0], /^[0-9a-f]{32}$/)
    const page = await doc.getPage(1)
    assert.deepEqual(page.view, [0, 0, 200, 100])
  } finally {
    await task.destroy()
  }
})
