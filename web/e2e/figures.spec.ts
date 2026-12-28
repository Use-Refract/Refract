import { deflateSync } from 'node:zlib'
import { expect, test, type Locator } from '@playwright/test'

const headers = { 'X-Refract': '1' }

// A one-colour PNG.
function png(width: number, height: number, rgb: [number, number, number]) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
    return n >>> 0
  })
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    let crc = 0xffffffff
    for (const byte of body) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length, 0)
    body.copy(out, 4)
    out.writeUInt32BE((crc ^ 0xffffffff) >>> 0, body.length + 4)
    return out
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const row = Buffer.concat([Buffer.from([0]), ...Array.from({ length: width }, () => Buffer.from(rgb))])
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array.from({ length: height }, () => row)))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

// A one-page PDF filled with blue.
function pdf() {
  const draw = '0 0 1 rg 0 0 200 100 re f'
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 4 0 R >>',
    `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`,
  ]
  let out = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = out.length
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = out.length
  out += `xref\n0 5\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  return Buffer.from(`${out}trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)
}

const middle = (canvas: Locator) =>
  canvas.evaluate((el: HTMLCanvasElement) =>
    Array.from(
      el
        .getContext('2d')!
        .getImageData(el.width / 2, el.height / 2, 1, 1)
        .data.subarray(0, 3),
    ),
  )

test('\\image shows the images of the project and inserts the chosen one as a figure', async ({ page, request }) => {
  test.setTimeout(60_000)
  await page.addInitScript(() => localStorage.setItem('refract-prefs', JSON.stringify({ language: 'en' })))
  const project = await (await request.post('/api/projects', { headers, data: { name: 'Figures' } })).json()
  const url = (path: string) => `/api/projects/${project.id}/file?path=${encodeURIComponent(path)}`
  const source = '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\n'
  const files: Record<string, string | Buffer> = {
    'main.tex': source,
    'figures/duration.png': png(400, 200, [255, 0, 0]),
    'figures/phases.pdf': pdf(),
    'figures/broken.png': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]),
  }
  for (const [path, data] of Object.entries(files))
    expect((await request.put(url(path), { headers, data })).ok()).toBeTruthy()
  await request.patch(`/api/projects/${project.id}`, { headers, data: { main_file: 'main.tex' } })
  const symbols = page.waitForResponse((r) => r.url().endsWith('/symbols'))
  await page.goto(`/p/${project.id}`)
  await page.getByRole('button', { name: 'main.tex' }).first().click()
  await symbols
  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')

  await page.keyboard.type('\\image')
  const option = (name: string) => page.getByRole('option', { name, exact: true })
  await expect(page.getByRole('option')).toHaveCount(3)
  // Real pictures, and a plain box for the file that can't be drawn.
  await expect(option('figures/duration.png').locator('canvas')).toBeVisible()
  await expect(option('figures/phases.pdf').locator('canvas')).toBeVisible()
  expect(await middle(option('figures/duration.png').locator('canvas'))).toEqual([255, 0, 0])
  expect(await middle(option('figures/phases.pdf').locator('canvas'))).toEqual([0, 0, 255])
  await expect(option('figures/broken.png').locator('.cm-figure-none')).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(option('figures/duration.png')).toHaveAttribute('aria-selected', 'true')
  await expect(page.locator('.cm-figure-preview canvas')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('figures.png'), animations: 'disabled' })

  // Typing on narrows the list; the keyboard chooses.
  await page.keyboard.type('pha')
  await expect(page.getByRole('option')).toHaveCount(1)
  await page.waitForTimeout(100) // Enter is ignored for a moment after the list changes
  await page.keyboard.press('Enter')
  await page.keyboard.type('Phases of sleep')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\n\\end{document}')
  await expect
    .poll(async () => (await request.get(url('main.tex'), { headers })).text())
    .toBe(
      source +
        [
          '\\begin{figure}',
          '  \\centering',
          '  \\includegraphics[width=\\linewidth]{figures/phases.pdf}',
          '  \\caption{Phases of sleep}',
          '  \\label{fig:phases}',
          '\\end{figure}',
          '\\end{document}',
        ].join('\n'),
    )

  const preview = page.getByRole('region', { name: 'PDF preview', exact: true })
  await preview.getByRole('button', { name: 'Compile', exact: true }).click()
  await expect(preview.locator('[data-page="1"]')).toContainText('Phases of sleep', { timeout: 40_000 })
})
