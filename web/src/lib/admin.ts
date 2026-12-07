export type Account = {
  id: string
  email: string
  has_password: boolean
  email_verified: boolean
  is_admin: boolean
  locked: boolean
  created_at: number
  last_seen_at: number
}

/** The states that need an administrator's attention, in the order they are listed. */
export type Attention = 'locked' | 'unconfirmed' | 'nopassword'

/** The attention state of an account that matters most, or null when it needs none. */
export function attention(a: Account): Attention | null {
  if (a.locked) return 'locked'
  if (!a.email_verified) return 'unconfirmed'
  if (!a.has_password) return 'nopassword'
  return null
}

/** Whether an account is in a state (an account can be in several at once). */
export function inState(a: Account, state: Attention): boolean {
  if (state === 'locked') return a.locked
  if (state === 'unconfirmed') return !a.email_verified
  return !a.has_password
}

/** Locked first, then unconfirmed or without a password, then the rest; alphabetical within each group. */
export function sortAccounts(accounts: Account[]): Account[] {
  const rank = (a: Account) => (a.locked ? 0 : !a.email_verified || !a.has_password ? 1 : 2)
  return [...accounts].sort((a, b) => rank(a) - rank(b) || a.email.localeCompare(b.email))
}

/** How many accounts are in each attention state. */
export function attentionCounts(accounts: Account[]): Record<Attention, number> {
  return {
    locked: accounts.filter((a) => inState(a, 'locked')).length,
    unconfirmed: accounts.filter((a) => inState(a, 'unconfirmed')).length,
    nopassword: accounts.filter((a) => inState(a, 'nopassword')).length,
  }
}

/** A size for people: "512 B", "3.4 KB", "12 MB", with one decimal below 10. */
export function formatBytes(bytes: number, lang: string): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = Math.max(0, bytes)
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  const small = unit > 0 && value < 10
  const text = new Intl.NumberFormat(lang, {
    minimumFractionDigits: small ? 1 : 0,
    maximumFractionDigits: small ? 1 : 0,
  }).format(value)
  return `${text} ${units[unit]}`
}

/** "3 days ago", "yesterday", "now": the time since a Unix-seconds instant, in the language. */
export function relativeTime(unix: number, nowMs: number, lang: string): string {
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  const seconds = Math.max(0, Math.round(nowMs / 1000 - unix))
  if (seconds < 60) return rtf.format(0, 'second')
  const steps: [number, Intl.RelativeTimeFormatUnit][] = [
    [60, 'minute'],
    [60, 'hour'],
    [24, 'day'],
    [30, 'month'],
    [12, 'year'],
  ]
  let value = seconds
  let unit: Intl.RelativeTimeFormatUnit = 'second'
  for (const [size, next] of steps) {
    if (value < size) break
    value = Math.floor(value / size)
    unit = next
  }
  return rtf.format(-value, unit)
}

/** A calendar date for people; the year is left out for dates in the current year. */
export function shortDate(unix: number, nowMs: number, lang: string): string {
  const d = new Date(unix * 1000)
  const sameYear = d.getFullYear() === new Date(nowMs).getFullYear()
  return d.toLocaleDateString(lang, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })
}
