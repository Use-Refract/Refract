import { expect, test } from '@playwright/test'

const headers = { 'X-Refract': '1' }

// The sidebar is too narrow for every tab label by default (Search alone needs about 75px of the
// 64 each tab gets): the active tab keeps its label and the others show only their icon, keeping
// their name for assistive technology and in the tooltip. No label is ever cut off.
for (const [language, names] of [
  ['en', ['Files', 'Chats', 'Search']],
  ['es', ['Archivos', 'Chats', 'Buscar']],
] as const) {
  test(`sidebar tabs show the active label whole and the others as icons (${language})`, async ({ page, request }) => {
    await page.addInitScript(
      (language) => localStorage.setItem('refract-prefs', JSON.stringify({ language })),
      language,
    )
    const p = await (
      await request.post('/api/projects', { headers, data: { name: 'Tabs', template: 'article' } })
    ).json()
    await page.goto(`/p/${p.id}`)
    const tabs = page.getByRole('tablist').first()
    for (const [i, name] of names.entries()) {
      await tabs.getByRole('tab', { name, exact: true }).click()
      await expect(tabs.getByRole('tab', { name, exact: true })).toHaveAttribute('aria-selected', 'true')
      for (const [j, other] of names.entries()) {
        const label = tabs.getByRole('tab', { name: other, exact: true }).locator('span')
        if (i === j) {
          await expect(label).toBeVisible()
          expect(await label.evaluate((s) => s.scrollWidth <= s.clientWidth)).toBe(true)
        } else {
          await expect(label).toBeHidden()
          await expect(tabs.getByRole('tab', { name: other, exact: true })).toHaveAttribute('title', other)
        }
      }
      // The thumb settles under the active tab.
      await expect
        .poll(() =>
          tabs.evaluate((el) => {
            const t = el.querySelector('span[aria-hidden]')!.getBoundingClientRect()
            const a = el.querySelector('[aria-selected=true]')!.getBoundingClientRect()
            return Math.round(Math.abs(t.left - a.left) + Math.abs(t.width - a.width))
          }),
        )
        .toBe(0)
    }
  })
}
