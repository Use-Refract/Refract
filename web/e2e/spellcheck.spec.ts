import { expect, test, type Page } from '@playwright/test'

const headers = { 'X-Refract': '1' }
const source = [
  '\\documentclass{article}',
  '\\usepackage[english,spanish]{babel}',
  '\\begin{document}',
  'Texto normal con \\textbf{negrita} aqui \\cite{zzkey99} y $xqzvw$ ademas.',
  '% comentariox',
  '\\end{document}',
].join('\n')

async function open(page: Page, request: Parameters<Parameters<typeof test>[2]>[0]['request'], text: string) {
  const project = await (
    await request.post('/api/projects', { headers, data: { name: 'Spelling', template: 'article' } })
  ).json()
  const put = await request.put(`/api/projects/${project.id}/file?path=main.tex`, { headers, data: text })
  expect(put.ok()).toBe(true)
  await page.goto(`/p/${project.id}`)
  await page.getByRole('button', { name: 'main.tex' }).first().click()
  await expect(page.locator('.cm-content')).toBeVisible()
  return project.id as string
}

// What the browser decides to underline is its own business: this checks the attributes it reads.
test('the editor asks the browser to spellcheck prose in the document language, and not LaTeX syntax', async ({
  page,
  request,
}) => {
  await open(page, request, source)
  const content = page.locator('.cm-content')
  await expect(content).toHaveAttribute('spellcheck', 'true')
  await expect(content).toHaveAttribute('lang', 'es')
  await expect(content).toHaveAttribute('autocorrect', 'off')
  await expect(content).toHaveAttribute('autocapitalize', 'off')

  const skipped = page.locator('.cm-content [spellcheck="false"]')
  await expect(skipped.filter({ hasText: 'zzkey99' })).toHaveCount(1)
  await expect(skipped.filter({ hasText: 'xqzvw' })).toHaveCount(1)
  await expect(skipped.filter({ hasText: 'comentariox' })).toHaveCount(1)
  await expect(skipped.filter({ hasText: /^\\textbf$/ })).toHaveCount(1)
  // Prose is outside every skipped span.
  const prose = await skipped.allTextContents()
  expect(prose.join(' ')).not.toContain('Texto normal')
  expect(prose.join(' ')).not.toContain('negrita')
  expect(prose.join(' ')).not.toContain('ademas')
})

test('Spellcheck can be turned off in Settings, and a project can choose its language', async ({ page, request }) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem('refract-prefs'))
      localStorage.setItem('refract-prefs', JSON.stringify({ language: 'en' }))
  })
  await open(page, request, source)
  const content = page.locator('.cm-content')
  await expect(content).toHaveAttribute('lang', 'es')

  await page.getByRole('button', { name: 'Spelling' }).click()
  await page.getByRole('menuitem', { name: 'Spelling language' }).click()
  await page.getByRole('menuitemradio', { name: 'Français' }).click()
  await expect(content).toHaveAttribute('lang', 'fr')

  await page.evaluate(() =>
    localStorage.setItem('refract-prefs', JSON.stringify({ language: 'en', spellcheck: false })),
  )
  await page.reload()
  await page.getByRole('button', { name: 'main.tex' }).first().click()
  await expect(page.locator('.cm-content')).toHaveAttribute('spellcheck', 'false')
  await expect(page.locator('.cm-content')).toHaveAttribute('lang', 'fr') // the choice is kept per project
})
