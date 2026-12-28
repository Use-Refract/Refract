import { expect, test } from '@playwright/test'

const headers = { 'X-Refract': '1' }
const source = [
  '\\documentclass{article}',
  '\\begin{document}',
  '\\section{Method}',
  'Seven nights of sleep.',
  '\\subsection{Diary}',
  'Written on waking.',
  '',
  '\\section{Discussion}',
  'Weekends differ',
  '\\end{document}',
].join('\n')

test('sections fold and unfold, and a jump opens the one it lands in', async ({ page, request }) => {
  test.setTimeout(30_000)
  await page.addInitScript(() => localStorage.setItem('refract-prefs', JSON.stringify({ language: 'en' })))
  const project = await (await request.post('/api/projects', { headers, data: { name: 'Folding' } })).json()
  const url = `/api/projects/${project.id}/file?path=main.tex`
  expect((await request.put(url, { headers, data: source })).ok()).toBeTruthy()
  await request.patch(`/api/projects/${project.id}`, { headers, data: { main_file: 'main.tex' } })
  await page.goto('/p/' + project.id)
  await page.getByRole('button', { name: 'main.tex' }).first().click()
  const content = page.locator('.cm-content')
  await expect(content).toContainText('Seven nights')

  // The arrow beside a heading folds that section only.
  // CodeMirror keeps one more, invisible, to size the gutter.
  const arrows = page.locator('.cm-foldGutter').getByTitle('Fold section', { exact: true }).filter({ visible: true })
  await expect(arrows).toHaveCount(3)
  await arrows.first().click()
  await expect(content).not.toContainText('Seven nights')
  await expect(content).not.toContainText('Diary')
  await expect(content).toContainText('Weekends differ')

  // From the palette, all of them; the outline opens the one it goes to.
  const command = async (name: string) => {
    await page.keyboard.press('ControlOrMeta+k')
    await page.keyboard.type(name)
    await page.getByRole('option', { name: new RegExp('^' + name) }).click()
  }
  await command('Fold all sections')
  await expect(content).not.toContainText('Weekends differ')
  await expect(content).toContainText('Discussion')
  await page.screenshot({ path: test.info().outputPath('folded.png'), animations: 'disabled' })
  await page
    .getByRole('navigation', { name: 'Outline', exact: true })
    .getByRole('button', { name: 'Diary', exact: true })
    .click()
  await expect(content).toContainText('Written on waking')
  await expect(content).not.toContainText('Weekends differ')

  // A match that ends where the section ends opens it too.
  await page.keyboard.press('ControlOrMeta+Shift+f')
  await page.keyboard.type('differ')
  await page.getByRole('treeitem', { name: /Weekends differ/ }).click()
  await expect(content).toContainText('Weekends differ')

  await command('Fold all sections')
  await expect(content).not.toContainText('Weekends differ')
  await command('Unfold all sections')
  await expect(content).toContainText('Written on waking')
  await expect(content).toContainText('Weekends differ')

  // With the keyboard, on the heading's line.
  await content.click()
  await page.keyboard.press('ControlOrMeta+Home')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  const mac = await page.evaluate(() => /Mac/.test(navigator.platform))
  await page.keyboard.press(mac ? 'Meta+Alt+BracketLeft' : 'Control+Shift+BracketLeft')
  await expect(content).not.toContainText('Seven nights')

  // A new heading can be folded, and the file never changed by folding.
  expect(await (await request.get(url, { headers })).text()).toBe(source)
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('End')
  await page.keyboard.insertText('\n\\section{New}\nFresh text')
  await expect(arrows).toHaveCount(2)
})
