// Run with: node --test web/src/lib/admin.test.ts
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attentionCounts, formatBytes, relativeTime, shortDate, sortAccounts, type Account } from './admin.ts'

const base: Account = {
  id: '',
  email: '',
  has_password: true,
  email_verified: true,
  is_admin: false,
  locked: false,
  created_at: 0,
  last_seen_at: 0,
}
const acct = (email: string, over: Partial<Account> = {}): Account => ({ ...base, id: email, email, ...over })

test('locked accounts come first, then those needing attention, then the rest alphabetically', () => {
  const list = [
    acct('d@x'),
    acct('c@x', { has_password: false }),
    acct('b@x', { locked: true }),
    acct('a@x'),
    acct('e@x', { email_verified: false }),
    acct('a-locked@x', { locked: true, email_verified: false }),
  ]
  assert.deepEqual(
    sortAccounts(list).map((a) => a.email),
    ['a-locked@x', 'b@x', 'c@x', 'e@x', 'a@x', 'd@x'],
  )
})

test('sorting does not change the input', () => {
  const list = [acct('b@x'), acct('a@x', { locked: true })]
  sortAccounts(list)
  assert.equal(list[0].email, 'b@x')
})

test('attention counts every account in each state', () => {
  const list = [
    acct('a@x', { locked: true }),
    acct('b@x', { email_verified: false }),
    acct('c@x', { has_password: false }),
  ]
  assert.deepEqual(attentionCounts(list), { locked: 1, unconfirmed: 1, nopassword: 1 })
})

test('sizes use KB, MB and GB, with one decimal below 10', () => {
  assert.equal(formatBytes(0, 'en'), '0 B')
  assert.equal(formatBytes(512, 'en'), '512 B')
  assert.equal(formatBytes(1536, 'en'), '1.5 KB')
  assert.equal(formatBytes(10 * 1024, 'en'), '10 KB')
  assert.equal(formatBytes(5 * 1024 * 1024, 'en'), '5.0 MB')
  assert.equal(formatBytes(2.5 * 1024 ** 3, 'en'), '2.5 GB')
  assert.equal(formatBytes(1536, 'es'), '1,5 KB')
})

test('relative time picks the largest whole unit', () => {
  const now = Date.UTC(2026, 5, 15, 12)
  const ago = (s: number) => relativeTime(now / 1000 - s, now, 'en')
  assert.equal(ago(10), 'now')
  assert.equal(ago(5 * 60), '5 minutes ago')
  assert.equal(ago(3 * 3600), '3 hours ago')
  assert.equal(ago(86400), 'yesterday')
  assert.equal(ago(3 * 86400), '3 days ago')
  assert.equal(ago(70 * 86400), '2 months ago')
  assert.equal(ago(800 * 86400), '2 years ago')
  assert.equal(relativeTime(now / 1000 - 3 * 86400, now, 'es'), 'hace 3 días')
})

test('dates leave out the current year', () => {
  const now = Date.UTC(2026, 5, 15, 12)
  assert.equal(shortDate(Date.UTC(2026, 0, 5, 12) / 1000, now, 'en'), 'Jan 5')
  assert.equal(shortDate(Date.UTC(2024, 0, 5, 12) / 1000, now, 'en'), 'Jan 5, 2024')
})
