import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { account, others, paper } from './paper.ts'
import { direct, reply, request, rough } from './script.mjs'

// The README screenshots, in one session: sign in, set up a model provider and a paper, then walk
// through the features. Each shot is a PNG at the top of the output folder, test-results/screenshots/
// (the Makefile makes the .webp files from them).
const out = join(import.meta.dirname, '..', 'test-results', 'screenshots')
const headers = { 'X-Refract': '1' }
const modelURL = `http://127.0.0.1:${process.env.REFRACT_SHOTS_MODEL_PORT || 18191}`

test.use({ colorScheme: 'light' })

// A clean frame: the pointer out of the way (unless a menu needs it), no toasts, tooltips, caret or
// animations, and menus and dialogs done opening.
async function shot(page: Page, name: string, { moveMouse = true } = {}) {
  if (moveMouse) await page.mouse.move(1599, 999)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(500)
  await page.screenshot({
    path: join(out, `${name}.png`),
    animations: 'disabled',
    caret: 'hide',
    style: '[data-sonner-toaster], [data-slot="tooltip-content"] { display: none !important; }',
  })
}

const theme = (page: Page, colorScheme: 'light' | 'dark') => page.emulateMedia({ colorScheme })

async function compile(page: Page) {
  await page.keyboard.press('ControlOrMeta+Enter')
  await expect(page.getByRole('button', { name: 'Compile status and problems' })).toContainText('Compiled', {
    timeout: 120_000,
  })
  await expect
    .poll(() => page.locator('[data-page="1"] canvas').evaluate((c: HTMLCanvasElement) => c.width))
    .toBeGreaterThan(0)
}

// Selects text in the editor with the mouse, as a person would.
async function select(page: Page, text: string) {
  const box = await page.locator('.cm-content').evaluate((content, text) => {
    const walk = document.createTreeWalker(content, NodeFilter.SHOW_TEXT)
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const at = node.textContent!.indexOf(text)
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + text.length)
      const rects = [...range.getClientRects()]
      const [first, last] = [rects[0], rects[rects.length - 1]]
      return {
        x1: first.left + 1,
        y1: first.top + first.height / 2,
        x2: last.right - 1,
        y2: last.top + last.height / 2,
      }
    }
    throw new Error(`${text} is not in the editor`)
  }, text)
  await page.mouse.move(box.x1, box.y1)
  await page.mouse.down()
  await page.mouse.move(box.x2, box.y2, { steps: 8 })
  await page.mouse.up()
}

// Picks a model, and a reasoning level, in the composer's model menu.
async function pickModel(page: Page, name: string, effort?: string) {
  await page.getByRole('button', { name: 'Model and reasoning' }).click()
  await page.getByRole('menuitem', { name: /^Model/ }).hover()
  await page.getByRole('menuitem', { name, exact: true }).click()
  if (!effort) return
  await page.getByRole('button', { name: 'Model and reasoning' }).click()
  await page.getByRole('menuitem', { name: new RegExp(`^${effort}`) }).click()
}

test('README screenshots', async ({ page }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('refract-prefs'))
      localStorage.setItem(
        'refract-prefs',
        JSON.stringify({ language: 'en', model: 'lmstudio:qwen3-32b', chatHeight: 520 }),
      )
  })

  // Sign in.
  await page.goto('/')
  const email = page.getByRole('textbox', { name: 'Email' })
  await email.fill(account)
  await page.getByRole('textbox', { name: 'Password' }).fill(process.env.REFRACT_SHOTS_PASSWORD ?? '')
  await page.getByRole('textbox', { name: 'Password' }).blur()
  await shot(page, 'login')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page.getByRole('button', { name: 'New', exact: true })).toBeVisible()

  // The projects, and a local model server.
  const api = page.request
  for (const p of others) {
    const r = await api.post('/api/projects', { headers, data: { name: p.name, template: p.template } })
    expect(r.ok(), await r.text()).toBeTruthy()
  }
  const project = await (
    await api.post('/api/projects', { headers, data: { name: 'Tidal forcing of coastal upwelling' } })
  ).json()
  for (const [path, data] of Object.entries(paper))
    expect((await api.put(`/api/projects/${project.id}/file?path=${path}`, { headers, data })).ok()).toBeTruthy()
  await api.patch(`/api/projects/${project.id}`, { headers, data: { main_file: 'main.tex' } })
  const lmstudio = await api.put('/api/providers/lmstudio', {
    headers,
    data: { kind: 'compat', name: 'LM Studio', base_url: `${modelURL}/v1` },
  })
  expect(lmstudio.ok(), await lmstudio.text()).toBeTruthy()

  // Settings → Assistant, with the provider.
  await page.reload()
  await page.getByRole('button', { name: 'Account menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Settings', exact: true }).click()
  await page.getByRole('tab', { name: 'Assistant', exact: true }).click()
  await expect(page.getByText('LM Studio', { exact: true })).toBeVisible()
  await shot(page, 'settings')
  await page.keyboard.press('Escape')

  // A cloud provider too, whose models take a reasoning level (the picker shows both).
  const openrouter = await api.put('/api/providers/openrouter', {
    headers,
    data: { kind: 'openrouter', name: 'OpenRouter', api_key: 'screenshots', base_url: `${modelURL}/api/v1` },
  })
  expect(openrouter.ok(), await openrouter.text()).toBeTruthy()

  // The paper, compiled.
  await page.goto(`/p/${project.id}`)
  await page.getByRole('button', { name: 'sections', exact: true }).click()
  await page.getByRole('button', { name: 'main.tex' }).first().click()
  await compile(page)

  // The assistant: reasoning, an edit under review, and its explanation.
  await page.getByPlaceholder('Ask anything').fill(request)
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Accept all' })).toBeVisible({ timeout: 30_000 })
  await page.getByRole('button', { name: 'Open chat' }).click()
  await page.getByRole('button', { name: 'Reasoning', exact: true }).click()
  await expect(page.getByText(reply.slice(0, 30))).toBeVisible()
  await shot(page, 'hero-light')
  await theme(page, 'dark')
  await shot(page, 'hero-dark')
  await theme(page, 'light')

  // Docked to the side.
  await page.getByRole('button', { name: 'Dock to the side' }).click()
  await page.getByRole('button', { name: 'Reasoning', exact: true }).click()
  // The docked panel's header is wider than the panel, and focusing the button scrolls it sideways.
  await page.evaluate(() => document.querySelectorAll('*').forEach((e) => (e.scrollLeft = 0)))
  await shot(page, 'docked')
  await page.getByRole('button', { name: 'Float over the editor' }).click()
  await page.getByRole('button', { name: 'Collapse assistant' }).click()

  // The model menu: reasoning levels up front, models by provider.
  await pickModel(page, 'Claude Sonnet 4.5', 'High')
  await page.getByRole('button', { name: 'Model and reasoning' }).click()
  await page.getByRole('menuitem', { name: /^Model/ }).hover()
  await expect(page.getByRole('menuitem', { name: 'qwen3-32b', exact: true })).toBeVisible()
  await shot(page, 'models', { moveMouse: false })
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await pickModel(page, 'qwen3-32b')

  // Accept the change: it lands in the file and in the history.
  await page.getByRole('button', { name: 'Accept all' }).click()
  await expect(page.locator('.cm-content')).toContainText(direct)
  await compile(page)
  await page.getByRole('button', { name: 'Tidal forcing of coastal upwelling' }).click()
  await page.getByRole('menuitem', { name: 'History', exact: true }).click()
  await page.getByRole('button', { name: new RegExp(`^ai: ${request}`) }).click()
  await expect(page.getByRole('dialog').getByText('main.tex')).toBeVisible()
  await shot(page, 'history')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toBeHidden()

  // A quick action on a selected sentence, as an inline word diff.
  await select(page, rough)
  await page.getByRole('button', { name: 'Improve', exact: true }).click()
  await expect(page.locator('.cm-content')).toContainText('an assumption')
  await shot(page, 'quick-action')
  await page.keyboard.press('Escape')

  // The command palette, in the dark.
  await theme(page, 'dark')
  await page.locator('.cm-content').click()
  await page.keyboard.press('ControlOrMeta+K')
  await expect(page.getByPlaceholder('Type a command, a file or a question…')).toBeVisible()
  await shot(page, 'palette')
  await page.keyboard.press('Escape')
  await theme(page, 'light')

  // Search in the project.
  await page.keyboard.press('ControlOrMeta+Shift+F')
  await page.getByRole('textbox', { name: 'Search in project' }).fill('upwelling')
  await expect(page.getByRole('status').filter({ hasText: '7 results · in 2 files' })).toBeVisible()
  await shot(page, 'search')
  await page.keyboard.press('Escape')

  // The project list, in the dark.
  await theme(page, 'dark')
  await page.goto('/')
  await expect(page.getByText(others[0].name)).toBeVisible()
  await shot(page, 'projects')
  await theme(page, 'light')

  // New → From a template…
  await page.getByRole('button', { name: 'New', exact: true }).click()
  await page.getByRole('menuitem', { name: 'From a template…', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'New project', exact: true })
  await dialog.getByRole('radio', { name: 'Article', exact: true }).check()
  await dialog.getByRole('textbox', { name: 'Project name', exact: true }).fill('Cruise report: autumn survey')
  await shot(page, 'templates')
})
