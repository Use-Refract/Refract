import { expect, test, type Page } from '@playwright/test'

const day = 86400
const now = Math.floor(Date.now() / 1000)
const admin = {
  id: 'admin',
  email: 'admin@example.com',
  has_password: true,
  email_verified: true,
  is_admin: true,
  locked: false,
  created_at: now - 90 * day,
  last_seen_at: now - 60,
}
const member = { ...admin, id: 'member', email: 'member@example.com', is_admin: false, last_seen_at: 0 }

type Account = typeof admin

// Mocks the admin API for a signed-in administrator. Posted actions are
// recorded; `reply` answers them.
async function mockAdmin(
  page: Page,
  accounts: Account[],
  reply: (body: Record<string, unknown>) => unknown = () => ({}),
) {
  const posted: Record<string, unknown>[] = []
  await page.addInitScript(() => localStorage.setItem('refract-prefs', JSON.stringify({ language: 'en' })))
  await page.route('**/api/me', (route) => route.fulfill({ json: { ...admin, can_sign_out: true } }))
  await page.route('**/api/admin/accounts/report?*', (route) =>
    route.fulfill({
      json: {
        projects: [],
        models: [{ model: 'm1', input_tokens: 10, output_tokens: 5 }],
      },
    }),
  )
  await page.route('**/api/admin/accounts', async (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: accounts })
    const body = route.request().postDataJSON()
    posted.push(body)
    await route.fulfill({ json: reply(body) })
  })
  return posted
}

// The server in these tests runs without sign-in and refuses /admin itself,
// so the page is reached through the menu, as a signed-in administrator would.
async function openAdmin(page: Page) {
  await page.goto('/')
  await page.getByRole('button', { name: 'Account menu', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Account administration', exact: true }).click()
  await expect(page).toHaveURL(/\/admin$/)
}

test('an administrator can create a member and delete them after confirmation', async ({ page }) => {
  const email = 'browser-admin-fixture@example.com'
  const created = { ...member, id: 'new', email }
  let accounts = [admin]
  const posted = await mockAdmin(page, [], (body) => {
    if (body.action === 'add') accounts = [admin, created]
    if (body.action === 'remove') accounts = [admin]
    return body.action === 'add' ? { password: 'fixture generated password' } : {}
  })
  await page.route('**/api/admin/accounts', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: accounts }) : route.fallback(),
  )
  await openAdmin(page)
  await expect(page.getByRole('heading', { name: 'Account administration', level: 1 })).toBeVisible()

  await page.getByRole('button', { name: 'Add account', exact: true }).click()
  const dialog = page.getByRole('alertdialog')
  await dialog.getByLabel('Email', { exact: true }).fill(email)
  await dialog.getByRole('button', { name: 'Add account', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: `New password for ${email}` })).toBeVisible()
  await expect(dialog.getByLabel('Generated password')).toHaveClass(/font-mono/)
  await expect(dialog.getByText('It is shown only once.')).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Copy password', exact: true })).toBeVisible()
  await dialog.getByRole('button', { name: 'Done', exact: true }).click()

  const row = page.getByRole('button', { name: new RegExp(`^${email}`) })
  await row.click()
  await expect(page.getByRole('heading', { name: email, exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Project disk space' })).toBeVisible()
  await page.getByRole('button', { name: 'More actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Delete account', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: 'Delete this account?' })).toBeVisible()
  await expect(dialog.getByLabel('Current password', { exact: true })).toHaveCount(0)
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(row).toBeVisible()
  await page.getByRole('button', { name: 'More actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Delete account', exact: true }).click()
  await dialog.getByRole('button', { name: 'Delete account', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(row).toHaveCount(0)
  expect(posted.map((p) => p.action)).toEqual(['add', 'remove'])
})

test('the admin action dialog asks for the administrator password', async ({ page }) => {
  const posted = await mockAdmin(page, [admin, member], () => ({ password: 'fixture generated password' }))
  await openAdmin(page)
  await page.getByRole('button', { name: 'More actions', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Delete account', exact: true })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: new RegExp(`^${member.email}`) }).click()
  await page.getByRole('button', { name: 'Reset password', exact: true }).click()
  const dialog = page.getByRole('alertdialog')
  await dialog.getByLabel('Current password', { exact: true }).fill('fixture admin password')
  await dialog.getByRole('button', { name: 'Reset password', exact: true }).click()
  await expect(dialog.getByRole('heading', { name: `New password for ${member.email}` })).toBeVisible()
  expect(posted[0]).toMatchObject({
    action: 'reset',
    id: member.id,
    confirmed: true,
    password: 'fixture admin password',
  })
})

test('the list shows each account state and only offers what applies', async ({ page }) => {
  const locked = { ...member, id: 'locked', email: 'locked@example.com', locked: true }
  const unconfirmed = { ...member, id: 'unconfirmed', email: 'unconfirmed@example.com', email_verified: false }
  const nopass = { ...member, id: 'nopass', email: 'nopass@example.com', has_password: false }
  const posted = await mockAdmin(page, [admin, locked, member, nopass, unconfirmed], () => ({}))
  await openAdmin(page)
  const row = (email: string) => page.getByRole('button', { name: new RegExp(`^${email}`) })
  await expect(row(admin.email)).toContainText('Administrator')
  await expect(row(locked.email)).toContainText('Locked')
  await expect(row(unconfirmed.email)).toContainText('Unconfirmed email')
  await expect(row(nopass.email)).toContainText('No password')
  await expect(row(member.email)).toContainText('No recorded activity')
  await expect(row(admin.email)).toContainText('Active 1 minute ago')
  await expect(page.getByRole('searchbox', { name: 'Filter accounts' })).toHaveCount(0)

  // Accounts needing attention come first: locked, then unconfirmed or without a password.
  const emails = await page
    .getByRole('list')
    .getByRole('button')
    .evaluateAll((els) => els.map((el) => el.querySelector('span span')?.textContent))
  expect(emails).toEqual([locked.email, nopass.email, unconfirmed.email, admin.email, member.email])
  await expect(page.getByText('5 accounts', { exact: true })).toBeVisible()

  // The summary filters the list by state; pressing it again shows everyone.
  await expect(page.getByRole('button', { name: '1 locked', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '1 unconfirmed', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '1 without password', exact: true })).toBeVisible()
  await page.getByRole('button', { name: '1 unconfirmed', exact: true }).click()
  await expect(page.getByText('1 account', { exact: true })).toBeVisible()
  await expect(row(unconfirmed.email)).toBeVisible()
  await expect(row(member.email)).toHaveCount(0)
  await page.getByRole('button', { name: '1 unconfirmed', exact: true }).click()
  await expect(row(member.email)).toBeVisible()

  // Clear lockout is the primary action of a locked account and sits in the summary too.
  await expect(page.getByRole('button', { name: 'Clear lockouts (1)', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Clear lockout', exact: true })).toBeVisible()
  await row(member.email).click()
  await expect(page.getByRole('button', { name: 'Clear lockout', exact: true })).toHaveCount(0)
  await row(locked.email).click()
  await page.getByRole('button', { name: 'Clear lockout', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear lockout', exact: true }).click()
  await expect(page.getByRole('alertdialog')).toBeHidden()
  await expect(page.getByText(`Lockout cleared for ${locked.email}`)).toBeVisible()
  expect(posted[0]).toMatchObject({ action: 'unlock', id: locked.id })

  // The rare and destructive actions live in the More menu, Delete last.
  await page.getByRole('button', { name: 'More actions', exact: true }).click()
  await expect(page.getByRole('menuitem')).toHaveText(['Change email', 'Sign out everywhere', 'Delete account'])
})

test('without locked accounts the global lockout action stays available, and a long list can be filtered', async ({
  page,
}) => {
  const many = Array.from({ length: 10 }, (_, i) => ({ ...member, id: `m${i}`, email: `person${i}@lab.example` }))
  await mockAdmin(page, [admin, ...many])
  await openAdmin(page)
  // An address can be locked out with no account locked, so the action is always there.
  await expect(page.getByRole('button', { name: 'Clear all lockouts', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: /^Clear lockouts \(/ })).toHaveCount(0)
  await page.getByRole('searchbox', { name: 'Filter accounts' }).fill('person3')
  await expect(page.getByRole('button', { name: /^person/ })).toHaveCount(1)
  await page.getByRole('searchbox', { name: 'Filter accounts' }).fill('nobody')
  await expect(page.getByText('No account matches.')).toBeVisible()
})

test('the usage period can be changed', async ({ page }) => {
  await mockAdmin(page, [admin])
  const sinces: string[] = []
  await page.route('**/api/admin/accounts/report?*', (route) => {
    sinces.push(new URL(route.request().url()).searchParams.get('since') ?? '')
    return route.fulfill({ json: { projects: [], models: [{ model: 'm1', input_tokens: 10, output_tokens: 5 }] } })
  })
  await openAdmin(page)
  await expect(page.getByText('15 tokens').first()).toBeVisible()
  // One model: no Total row.
  await expect(page.getByText('Total', { exact: true })).toHaveCount(0)
  await page.getByRole('tab', { name: 'All time', exact: true }).click()
  await expect.poll(() => sinces.at(-1)).toBe('0')
})

test('a failed period change shows an error with retry, never the old figures as the new period', async ({ page }) => {
  await mockAdmin(page, [admin])
  let fail = true
  await page.route('**/api/admin/accounts/report?*', async (route) => {
    const since = new URL(route.request().url()).searchParams.get('since')
    if (since === '0' && fail) return route.fulfill({ status: 500, json: { error: 'boom' } })
    if (since === '0') await new Promise((r) => setTimeout(r, 400))
    const tokens = since === '0' ? 900 : 10
    return route.fulfill({ json: { projects: [], models: [{ model: 'm1', input_tokens: tokens, output_tokens: 5 }] } })
  })
  await openAdmin(page)
  await expect(page.getByText('15 tokens').first()).toBeVisible()
  await page.getByRole('tab', { name: 'All time', exact: true }).click()
  await expect(page.getByRole('tab', { name: 'All time', exact: true })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('alert').filter({ hasText: 'Could not load account usage and storage.' })).toBeVisible()
  await expect(page.getByText('15 tokens')).toHaveCount(0)
  fail = false
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.locator('dl[aria-busy="true"]')).toBeVisible()
  await expect(page.getByText('905 tokens')).toBeVisible()
  await expect(page.getByRole('alert').filter({ hasText: 'Could not load account usage' })).toHaveCount(0)
})

test('the state filter clears itself when its last account leaves the state', async ({ page }) => {
  const locked = { ...member, id: 'locked', email: 'locked@example.com', locked: true }
  let accounts = [admin, locked, member]
  await mockAdmin(page, [], () => {
    accounts = [admin, { ...locked, locked: false }, member]
    return {}
  })
  await page.route('**/api/admin/accounts', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: accounts }) : route.fallback(),
  )
  await openAdmin(page)
  await page.getByRole('button', { name: '1 locked', exact: true }).click()
  await expect(page.getByText('1 account', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Clear lockouts (1)', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Clear all lockouts', exact: true }).click()
  await expect(page.getByRole('button', { name: '1 locked', exact: true })).toHaveCount(0)
  await expect(page.getByText('3 accounts', { exact: true })).toBeVisible()
  await expect(page.getByText('No account matches.')).toHaveCount(0)
})

test('on a narrow screen the list and the account are two views', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mockAdmin(page, [admin, member])
  await openAdmin(page)
  const heading = page.getByRole('heading', { name: member.email, exact: true })
  await expect(heading).toBeHidden()
  const row = page.getByRole('button', { name: new RegExp(`^${member.email}`) })
  await row.click()
  await expect(heading).toBeVisible()
  await expect(heading).toBeFocused()
  await expect(page.getByRole('button', { name: new RegExp(`^${admin.email}`) })).toBeHidden()
  // More is an icon on narrow screens, and the actions stay on one row.
  const more = page.getByRole('button', { name: 'More actions', exact: true })
  await expect(more).toBeVisible()
  expect(await more.evaluate((el) => (el as HTMLElement).innerText.trim())).toBe('')
  const [a, b] = await Promise.all([
    page.getByRole('button', { name: 'Reset password', exact: true }).boundingBox(),
    more.boundingBox(),
  ])
  expect(Math.abs(a!.y - b!.y)).toBeLessThan(4)
  await page.getByRole('button', { name: 'All accounts', exact: true }).click()
  await expect(row).toBeFocused()
  await expect(heading).toBeHidden()
})

test('the actions confirm with the account they were for', async ({ page }) => {
  await mockAdmin(page, [admin, member])
  await openAdmin(page)
  await page.getByRole('button', { name: new RegExp(`^${member.email}`) }).click()
  await page.getByRole('button', { name: 'More actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Sign out everywhere', exact: true }).click()
  await page.getByRole('alertdialog').getByRole('button', { name: 'Sign out everywhere', exact: true }).click()
  await expect(page.getByText(`Sessions ended for ${member.email}`)).toBeVisible()
})

test('without sign-in there is no account administration', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('refract-prefs', JSON.stringify({ language: 'en' })))
  await page.goto('/')
  await page.getByRole('button', { name: 'Account menu', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Settings', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Account administration', exact: true })).toHaveCount(0)
  const res = await page.request.get('/api/admin/accounts', { headers: { 'X-Refract': '1' } })
  expect(res.status()).toBe(404)
  await page.keyboard.press('Escape')
  await page.goto('/admin')
  await expect(page.getByText('Page not found')).toBeVisible()
})

test('an administrator gets the admin page code before opening it', async ({ page }) => {
  await mockAdmin(page, [admin])
  const adminCode = page.waitForResponse((r) => /\/assets\/Admin-[^/]+\.js$/.test(r.url()))
  await page.goto('/')
  expect((await adminCode).ok()).toBe(true)
})
