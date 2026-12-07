import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const headers = { 'X-Refract': '1' }

async function project(page: Page, request: APIRequestContext, files: Record<string, string>) {
  await page.addInitScript(() => localStorage.setItem('refract-prefs', JSON.stringify({ language: 'en' })))
  const p = await (await request.post('/api/projects', { headers, data: { name: 'Project search' } })).json()
  for (const [path, data] of Object.entries(files)) {
    expect(
      (await request.put(`/api/projects/${p.id}/file?path=${encodeURIComponent(path)}`, { headers, data })).ok(),
    ).toBeTruthy()
  }
  await request.patch(`/api/projects/${p.id}`, { headers, data: { main_file: 'main.tex' } })
  await page.goto(`/p/${p.id}`)
  await expect(page.getByRole('button', { name: 'main.tex' }).first()).toBeVisible()
  return p
}

const files = {
  'main.tex': String.raw`\documentclass{article}
\begin{document}
\input{chapters/intro}
Quantum mechanics, once.
\end{document}`,
  'chapters/intro.tex': String.raw`\section{Intro}
First line.
A quantum leap, and
another quantum jump.`,
  'refs.bib': '@book{k, title={Nothing here}}',
}

const selection = (page: Page) => page.evaluate(() => window.getSelection()?.toString() ?? '')

test('search the project: grouped results, keyboard, opens at the match with it selected', async ({
  page,
  request,
}) => {
  await project(page, request, files)
  await page.keyboard.press('ControlOrMeta+Shift+F')
  const input = page.getByRole('textbox', { name: 'Search in project' })
  await expect(input).toBeFocused()
  await input.fill('quantum')

  const tree = page.getByRole('tree', { name: 'Search results' })
  await expect(page.getByRole('status').filter({ hasText: '3 results · in 2 files' })).toBeVisible()
  const headers = tree.getByRole('treeitem', { expanded: true })
  await expect(headers).toHaveCount(2)
  await expect(headers.nth(0)).toContainText('main.tex') // the main file first
  await expect(headers.nth(1)).toContainText('intro.tex')
  await expect(tree.locator('mark')).toHaveText(['Quantum', 'quantum', 'quantum'])

  // Collapse and expand a file.
  const mainGroup = tree.getByRole('treeitem', { level: 1 }).first()
  await mainGroup.click()
  await expect(tree.getByRole('treeitem')).toHaveCount(4)
  await mainGroup.click()
  await expect(tree.getByRole('treeitem')).toHaveCount(5)

  // The click left the main.tex header active; four steps down reach the last match in intro.tex.
  for (let i = 0; i < 4; i++) await input.press('ArrowDown')
  await expect(tree.getByRole('treeitem', { selected: true })).toContainText('another quantum jump')
  await input.press('Enter')
  await expect(page.getByRole('tab', { name: /intro\.tex/ })).toBeVisible()
  await expect.poll(() => selection(page)).toBe('quantum')
  await expect(page.locator('.cm-activeLine')).toContainText('another quantum jump')

  // Clicking a result opens that match too.
  await page.getByRole('treeitem', { name: /Quantum mechanics/ }).click()
  await expect(page.locator('.cm-activeLine')).toContainText('Quantum mechanics, once.')
  await expect.poll(() => selection(page)).toBe('Quantum')
})

test('options: match case and whole word', async ({ page, request }) => {
  await project(page, request, files)
  await page.keyboard.press('ControlOrMeta+Shift+F')
  const input = page.getByRole('textbox', { name: 'Search in project' })
  await input.fill('Quantum')
  await expect(page.getByRole('status').filter({ hasText: '3 results' })).toBeVisible()
  await page.getByRole('button', { name: 'Match case' }).click()
  await expect(page.getByRole('button', { name: 'Match case' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByRole('status').filter({ hasText: '1 result · in 1 file' })).toBeVisible()
  await page.getByRole('button', { name: 'Match case' }).click()
  await input.fill('quant')
  await expect(page.getByRole('status').filter({ hasText: '3 results' })).toBeVisible()
  await page.getByRole('button', { name: 'Match whole word' }).click()
  await expect(page.getByRole('status').filter({ hasText: 'No results' })).toBeVisible()
})

test('an unsaved edit is found', async ({ page, request }) => {
  await project(page, request, files)
  await page.getByRole('button', { name: 'main.tex' }).first().click()
  const editor = page.locator('.cm-content')
  await editor.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' zebracrossing')
  await page.keyboard.press('ControlOrMeta+Shift+F')
  await page.getByRole('textbox', { name: 'Search in project' }).fill('zebracrossing')
  await expect(page.getByRole('status').filter({ hasText: '1 result · in 1 file' })).toBeVisible()
  await expect(page.getByRole('tree', { name: 'Search results' }).locator('mark')).toHaveText('zebracrossing')
})

test('a selection in the editor becomes the query', async ({ page, request }) => {
  await project(page, request, files)
  await page.getByRole('button', { name: 'refs.bib' }).first().click()
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+A')
  await page.keyboard.press('ControlOrMeta+Shift+F')
  await expect(page.getByRole('textbox', { name: 'Search in project' })).toHaveValue('@book{k, title={Nothing here}}')
})

test('an invalid regular expression is a message', async ({ page, request }) => {
  await project(page, request, files)
  await page.keyboard.press('ControlOrMeta+Shift+F')
  await page.getByRole('button', { name: 'Use regular expression' }).click()
  const input = page.getByRole('textbox', { name: 'Search in project' })
  await input.fill('quantum(')
  await expect(page.getByRole('status').filter({ hasText: 'Invalid regular expression' })).toBeVisible()
  await expect(input).toHaveAttribute('aria-invalid', 'true')
  await input.fill('quan[a-z]+m')
  await expect(page.getByRole('status').filter({ hasText: '3 results' })).toBeVisible()
})

test('the shortcut is listed', async ({ page, request }) => {
  await project(page, request, files)
  await page.keyboard.press('?')
  await expect(page.getByText('Search in the project')).toBeVisible()
})

test('a file replaced through Upload is searched with its new text', async ({ page, request }) => {
  await project(page, request, files)
  await page.keyboard.press('ControlOrMeta+Shift+F')
  const input = page.getByRole('textbox', { name: 'Search in project' })
  await input.fill('quantum')
  await expect(page.getByRole('status').filter({ hasText: '3 results · in 2 files' })).toBeVisible()

  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({
      name: 'main.tex',
      mimeType: 'text/plain',
      buffer: Buffer.from('\\documentclass{article}\n\\begin{document}\nPhoton only.\n\\end{document}'),
    })
  await page.getByRole('button', { name: 'Replace', exact: true }).click()
  await expect(page.getByRole('status').filter({ hasText: '2 results · in 1 file' })).toBeVisible()
  await input.fill('photon')
  await expect(page.getByRole('status').filter({ hasText: '1 result · in 1 file' })).toBeVisible()
})
