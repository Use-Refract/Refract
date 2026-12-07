import { expect, test, type APIRequestContext, type Page } from '@playwright/test'

const headers = { 'X-Refract': '1' }

async function setup(page: Page, request: APIRequestContext) {
  const ctx = page.context()
  await ctx.addInitScript(() => localStorage.setItem('refract-prefs', JSON.stringify({ language: 'en' })))
  const p = await (await request.post('/api/projects', { headers, data: { name: 'Concurrent saves' } })).json()
  const put = await request.put(`/api/projects/${p.id}/file?path=main.tex`, { headers, data: 'base text' })
  expect(put.ok()).toBeTruthy()
  await request.patch(`/api/projects/${p.id}`, { headers, data: { main_file: 'main.tex' } })
  const open = async (pg: Page) => {
    await pg.goto(`/p/${p.id}`)
    await pg.getByRole('button', { name: 'main.tex' }).first().click()
    await expect(pg.locator('.cm-content')).toContainText('base text')
  }
  const a = page
  const b = await ctx.newPage()
  await open(a)
  await open(b)
  const onDisk = async () => (await request.get(`/api/projects/${p.id}/file?path=main.tex`, { headers })).text()
  return { a, b, onDisk }
}

async function typeAtEnd(page: Page, text: string) {
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(text)
}

const saved = (page: Page) => page.getByText('Saved', { exact: true })

test('a save from a stale tab becomes a conflict; Compare shows both; Keep mine wins', async ({ page, request }) => {
  const { a, b, onDisk } = await setup(page, request)
  await typeAtEnd(a, ' from A')
  await expect(saved(a)).toBeVisible()
  await expect.poll(onDisk).toBe('base text from A')

  await typeAtEnd(b, ' from B')
  const bar = b.getByTestId('conflict-bar')
  await expect(bar).toContainText('This file changed elsewhere (another tab, a pull or a restore).')
  await expect(b.getByText('Changed elsewhere, not saved')).toBeVisible()
  expect(await onDisk()).toBe('base text from A') // nothing was overwritten

  // Typing on keeps the text in the editor and does not save it.
  await typeAtEnd(b, '!')
  await b.waitForTimeout(1500)
  expect(await onDisk()).toBe('base text from A')

  await bar.getByRole('button', { name: 'Compare' }).click()
  const cmp = b.getByTestId('conflict-compare')
  await expect(cmp).toContainText('base text from B!')
  await expect(cmp).toContainText('base text from A')
  await cmp.getByRole('button', { name: 'Close comparison' }).click()
  await expect(cmp).toBeHidden()

  await bar.getByRole('button', { name: 'Keep mine' }).click()
  await expect(bar).toBeHidden()
  await expect(saved(b)).toBeVisible()
  await expect.poll(onDisk).toBe('base text from B!')
})

test('Use the other version asks first, then loads theirs and drops mine', async ({ page, request }) => {
  const { a, b, onDisk } = await setup(page, request)
  await typeAtEnd(a, ' from A')
  await expect(saved(a)).toBeVisible()
  await typeAtEnd(b, ' from B')
  const bar = b.getByTestId('conflict-bar')
  await expect(bar).toBeVisible()

  await bar.getByRole('button', { name: 'Use the other version' }).click()
  const dialog = b.getByRole('alertdialog')
  await expect(dialog).toContainText('will be discarded')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(bar).toBeVisible() // nothing changed

  await bar.getByRole('button', { name: 'Use the other version' }).click()
  await b.getByRole('alertdialog').getByRole('button', { name: 'Use the other version' }).click()
  await expect(bar).toBeHidden()
  await expect(b.locator('.cm-content')).toHaveText('base text from A')
  await expect(saved(b)).toBeVisible()
  expect(await onDisk()).toBe('base text from A')

  // Saving works again afterwards.
  await typeAtEnd(b, ' and B')
  await expect.poll(onDisk).toBe('base text from A and B')
})

test('a file without edits reloads silently when the tab comes back', async ({ page, request }) => {
  const { a, b } = await setup(page, request)
  await typeAtEnd(a, ' from A')
  await expect(saved(a)).toBeVisible()
  await expect(b.locator('.cm-content')).toHaveText('base text') // B has not looked yet

  await b.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await expect(b.locator('.cm-content')).toHaveText('base text from A')
  await expect(b.getByTestId('conflict-bar')).toBeHidden()
})

test('leaving the project with a conflict open asks first', async ({ page, request }) => {
  const { a, b } = await setup(page, request)
  await typeAtEnd(a, ' from A')
  await expect(saved(a)).toBeVisible()
  await typeAtEnd(b, ' from B')
  await expect(b.getByTestId('conflict-bar')).toBeVisible()

  const messages: string[] = []
  b.on('dialog', (d) => {
    messages.push(d.message())
    d.dismiss()
  })
  await b.getByRole('link', { name: 'All projects' }).click()
  await expect.poll(() => messages.length).toBe(1)
  expect(messages[0]).toContain('changed elsewhere')
  await expect(b.getByTestId('conflict-bar')).toBeVisible() // still here, text intact
  await expect(b.locator('.cm-content')).toContainText('from B')
})

test('text typed while the file is checked stays open when it was deleted elsewhere', async ({ page, request }) => {
  const { b } = await setup(page, request)
  const url = new URL(b.url())
  const pid = url.pathname.split('/')[2]
  await request.delete(`/api/projects/${pid}/file?path=main.tex`, { headers })
  // The check comes back "deleted" only after the person typed.
  await b.route('**/file?path=main.tex', async (route) => {
    if (route.request().method() !== 'HEAD') return route.fallback()
    await new Promise((r) => setTimeout(r, 2500))
    await route.fallback()
  })
  await b.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  await typeAtEnd(b, ' typed meanwhile')
  await expect(b.getByTestId('conflict-bar')).toBeVisible()
  await b.waitForTimeout(3000) // the delayed answer arrives
  await expect(b.getByRole('button', { name: 'Close main.tex' })).toBeVisible()
  await expect(b.getByTestId('conflict-bar')).toBeVisible()
  await expect(b.locator('.cm-content')).toContainText('typed meanwhile')
})

test('closing a tab whose save is refused keeps it open on the conflict', async ({ page, request }) => {
  const { a, b, onDisk } = await setup(page, request)
  await typeAtEnd(a, ' from A')
  await expect(saved(a)).toBeVisible()
  await b.route('**/file?path=main.tex', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    await new Promise((r) => setTimeout(r, 1000))
    await route.fallback()
  })
  await typeAtEnd(b, ' from B')
  await b.getByRole('button', { name: 'Close main.tex' }).click() // before the debounce fires
  const bar = b.getByTestId('conflict-bar')
  await expect(bar).toBeVisible()
  await expect(b.getByRole('button', { name: 'Close main.tex' })).toBeVisible()
  await expect(b.locator('.cm-content')).toContainText('from B')
  await bar.getByRole('button', { name: 'Compare' }).click()
  const cmp = b.getByTestId('conflict-compare')
  await expect(cmp).toContainText('base text from B')
  await expect(cmp).toContainText('base text from A')
  await cmp.getByRole('button', { name: 'Close comparison' }).click()
  await bar.getByRole('button', { name: 'Keep mine' }).click()
  await expect.poll(onDisk).toBe('base text from B')
})
