// Run with: node --test web/src/lib/pdfjs-legacy.test.ts
// The PDF viewer must work in browsers without the newest built-ins: pdf.js's default build
// calls Uint8Array.prototype.toHex on every document (Chrome 140+, Safari 18.2+), so on an
// older browser every PDF failed with "toHex is not a function".
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Remove what older browsers lack, before pdf.js loads, so the test means the same on a
// Node that has them.
const proto = Uint8Array.prototype as unknown as Record<string, unknown>
for (const name of ['toHex', 'toBase64', 'setFromHex', 'setFromBase64']) delete proto[name]
for (const name of ['fromHex', 'fromBase64']) delete (Uint8Array as unknown as Record<string, unknown>)[name]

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

test('the viewer loads the legacy build of pdf.js and its worker', () => {
  const source = readFileSync(new URL('../PdfViewer.tsx', import.meta.url), 'utf8')
  assert.match(source, /from 'pdfjs-dist\/legacy\/build\/pdf\.mjs'/)
  assert.match(source, /from 'pdfjs-dist\/legacy\/build\/pdf\.worker\.min\.mjs\?url'/)
  assert.doesNotMatch(source, /from 'pdfjs-dist\/build\//)
  assert.doesNotMatch(source, /import \* as pdfjs from 'pdfjs-dist'/)
})

test('the legacy build opens a PDF without Uint8Array hex and base64 built-ins', async () => {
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
