import { useEffect, useRef, useState, type FormEvent } from 'react'
import { ArrowLeft, ChevronDown, Loader2, MoreHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { api, errorText, RequestError, type ModelUsage } from '@/api'
import { useMe } from '@/components/AccountMenu'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Segmented } from '@/components/Segmented'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import {
  attention,
  attentionCounts,
  formatBytes,
  inState,
  relativeTime,
  shortDate,
  sortAccounts,
  type Account,
  type Attention,
} from '@/lib/admin'
import { cn } from '@/lib/utils'
import { lang, t, tn } from '@/lib/i18n'
import { Link, pageReady, reloadTo } from '@/lib/router'
import { compact, periodStart, totalTokens, type UsagePeriod } from '@/lib/usage'

const accountsURL = '/api/admin/accounts'

/** Show the filter field once the list is long enough to need it. */
const filterFrom = 8
type Report = { models: ModelUsage[]; projects: { id: string; name: string; trashed: boolean; bytes: number }[] }

const stateLabels: Record<Attention, (n: number) => string> = {
  locked: (n) => t('{n} locked', { n }),
  unconfirmed: (n) => t('{n} unconfirmed', { n }),
  nopassword: (n) => t('{n} without password', { n }),
}
type AccountAction = 'rename' | 'reset' | 'signout' | 'unlock' | 'remove'
type Action =
  | { kind: AccountAction; account: Account }
  | { kind: 'add'; account?: never }
  | { kind: 'unlock_all'; account?: never }

// Same tints as the matching badges; the ring marks the filter that is on.
const filterTints: Record<Attention, string> = {
  locked:
    'bg-destructive/10 text-destructive hover:bg-destructive/20 hover:text-destructive aria-pressed:bg-destructive/20 aria-pressed:ring-2 aria-pressed:ring-destructive/60 dark:bg-destructive/20 dark:hover:bg-destructive/30',
  unconfirmed:
    'border border-chatcn-amber-border bg-chatcn-amber-bg text-chatcn-amber hover:bg-chatcn-amber-bg hover:text-chatcn-amber hover:brightness-95 aria-pressed:ring-2 aria-pressed:ring-chatcn-amber/70 dark:hover:bg-chatcn-amber-bg dark:hover:brightness-125',
  nopassword:
    'border border-chatcn-amber-border bg-chatcn-amber-bg text-chatcn-amber hover:bg-chatcn-amber-bg hover:text-chatcn-amber hover:brightness-95 aria-pressed:ring-2 aria-pressed:ring-chatcn-amber/70 dark:hover:bg-chatcn-amber-bg dark:hover:brightness-125',
}

const accountActionLabels = {
  rename: () => t('Change email'),
  reset: () => t('Reset password'),
  signout: () => t('Sign out everywhere'),
  unlock: () => t('Clear lockout'),
  remove: () => t('Delete account'),
}

const actionDescriptions = {
  rename: (email: string) =>
    t('Change the sign-in address for {email} and revoke their Refract sessions and email links.', { email }),
  reset: (email: string) => t('Generate a new password for {email} and end all of their Refract sessions.', { email }),
  signout: (email: string) => t('End all Refract sessions for {email}.', { email }),
  unlock: (email: string) => t('Clear failed sign-in attempts for {email}.', { email }),
  remove: (email: string) =>
    t('Permanently delete {email}, their projects, history, chats and connections.', { email }),
}

export default function Admin() {
  const me = useMe()
  const [accounts, setAccounts] = useState<Account[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [version, setVersion] = useState(0)
  const [selected, setSelected] = useState('')
  const [action, setAction] = useState<Action | null>(null)
  const sorted = accounts ? sortAccounts(accounts) : []
  const account = sorted.find((a) => a.id === selected) ?? sorted[0]
  const hasPassword = accounts?.some((a) => a.id === me?.id && a.has_password) ?? false
  const [query, setQuery] = useState('')
  const [stateFilter, setStateFilter] = useState<Attention | null>(null)
  // Narrow screens show the list or the account, not both.
  const [now, setNow] = useState(() => Date.now())
  const [detailOpen, setDetailOpen] = useState(false)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const listRef = useRef<HTMLElement>(null)
  const refocus = useRef<'detail' | 'row' | null>(null)
  const counts = attentionCounts(accounts ?? [])
  const locked = counts.locked
  const needsAttention = counts.locked + counts.unconfirmed + counts.nopassword > 0
  const needle = query.trim().toLowerCase()
  // A filter whose last account left the state (a lockout cleared) no longer applies.
  const activeFilter = stateFilter && counts[stateFilter] > 0 ? stateFilter : null
  useEffect(() => {
    if (stateFilter && !activeFilter) setStateFilter(null)
  }, [stateFilter, activeFilter])
  const shown = sorted.filter((a) => a.email.includes(needle) && (!activeFilter || inState(a, activeFilter)))
  const lastAdmin = account?.is_admin && accounts?.filter((a) => a.is_admin).length === 1
  const showDetail = detailOpen && !!account

  useEffect(() => {
    // Only where one view shows at a time: moving focus on a desktop click would be noise.
    if (!refocus.current || window.matchMedia('(min-width: 48rem)').matches) {
      refocus.current = null
      return
    }
    if (refocus.current === 'detail') headingRef.current?.focus()
    else listRef.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus()
    refocus.current = null
  }, [detailOpen])

  function openAccount(id: string) {
    setSelected(id)
    refocus.current = 'detail'
    setDetailOpen(true)
  }

  function closeDetail() {
    refocus.current = 'row'
    setDetailOpen(false)
  }

  useEffect(() => {
    const controller = new AbortController()
    api<Account[]>(accountsURL, { signal: controller.signal })
      .then((items) => {
        setAccounts(items)
        setNow(Date.now())
        setLoadError('')
      })
      .catch((error) => {
        if (controller.signal.aborted) return
        setAccounts(null)
        setLoadError(
          error instanceof RequestError && error.status === 404 ? t('Page not found') : t('Could not load accounts.'),
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) pageReady()
      })
    return () => controller.abort()
  }, [version])

  return (
    <div className="h-dvh overflow-y-auto bg-background">
      <main
        className={cn(
          'mx-auto max-w-6xl space-y-6 px-5 py-8 max-md:pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-8',
          showDetail && 'max-md:space-y-3 max-md:pt-3',
        )}
      >
        <Link
          to="/"
          className={cn(
            'inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground',
            showDetail && 'max-md:hidden',
          )}
        >
          <ArrowLeft aria-hidden="true" className="size-4" /> {t('All projects')}
        </Link>
        {loadError ? (
          <p role="alert">{loadError}</p>
        ) : (
          <>
            <header className={cn('flex flex-wrap items-center justify-between gap-4', showDetail && 'max-md:hidden')}>
              <h1 className="text-2xl font-semibold tracking-tight">{t('Account administration')}</h1>
              {accounts && (
                <div className="flex flex-wrap items-center gap-2">
                  {/* Lockouts also cover network addresses, which no account row shows: always available. */}
                  <Button
                    variant={locked > 0 ? 'outline' : 'ghost'}
                    className="max-md:h-11"
                    onClick={() => setAction({ kind: 'unlock_all' })}
                  >
                    {locked > 0 ? t('Clear lockouts ({count})', { count: locked }) : t('Clear all lockouts')}
                  </Button>
                  <Button variant="outline" className="max-md:h-11" onClick={() => setAction({ kind: 'add' })}>
                    {t('Add account')}
                  </Button>
                </div>
              )}
            </header>
            {!accounts ? (
              <p role="status" className="text-sm text-muted-foreground">
                {t('Loading…')}
              </p>
            ) : (
              <>
                {needsAttention && (
                  <div
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-2 text-sm',
                      showDetail && 'max-md:hidden',
                    )}
                  >
                    <div role="group" aria-label={t('Needs attention')} className="flex flex-wrap items-center gap-2">
                      {(['locked', 'unconfirmed', 'nopassword'] as const)
                        .filter((k) => counts[k] > 0)
                        .map((k) => (
                          <Button
                            key={k}
                            size="xs"
                            variant="ghost"
                            className={cn('max-md:h-11 max-md:px-3', filterTints[k])}
                            aria-pressed={activeFilter === k}
                            onClick={() => setStateFilter(activeFilter === k ? null : k)}
                          >
                            {stateLabels[k](counts[k])}
                          </Button>
                        ))}
                    </div>
                  </div>
                )}
                <div className="grid items-start gap-5 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                  <section
                    ref={listRef}
                    className={cn('overflow-hidden rounded-xl border bg-card', showDetail && 'max-md:hidden')}
                    aria-label={t('Accounts')}
                  >
                    <div className="flex items-center justify-between gap-2 border-b px-4 py-2 text-xs text-muted-foreground">
                      <span role="status">{tn(shown.length, '{n} account', '{n} accounts')}</span>
                    </div>
                    {accounts.length > filterFrom && (
                      <div className="border-b p-2">
                        <Input
                          type="search"
                          value={query}
                          onChange={(e) => setQuery(e.target.value)}
                          placeholder={t('Filter accounts')}
                          aria-label={t('Filter accounts')}
                        />
                      </div>
                    )}
                    <ul className="space-y-0.5 p-1.5">
                      {!shown.length && (
                        <li className="px-2.5 py-2 text-sm text-muted-foreground">{t('No account matches.')}</li>
                      )}
                      {shown.map((a) => (
                        <li key={a.id}>
                          <button
                            type="button"
                            onClick={() => openAccount(a.id)}
                            aria-pressed={account?.id === a.id}
                            className="flex h-14 w-full flex-col justify-center gap-0.5 rounded-md px-2.5 text-left text-sm transition-colors duration-100 outline-none hover:bg-foreground/[0.04] focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:bg-foreground/[0.07]"
                          >
                            <span className="flex min-w-0 items-center gap-2">
                              <span className="min-w-0 truncate" title={a.email}>
                                {a.email}
                              </span>
                              <AccountBadges account={a} compact />
                            </span>
                            <span className="truncate text-xs text-muted-foreground">{lastActive(a, now)}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                  {account && (
                    <section
                      className={cn(
                        'min-w-0 space-y-4 rounded-xl border bg-card p-4 max-md:border-0 max-md:bg-transparent max-md:p-0 sm:p-5 md:sticky md:top-4 md:max-h-[calc(100dvh-2rem)] md:overflow-y-auto',
                        !showDetail && 'max-md:hidden',
                      )}
                    >
                      <Button size="sm" variant="ghost" className="-ml-2 max-md:h-11 md:hidden" onClick={closeDetail}>
                        <ArrowLeft aria-hidden="true" /> {t('All accounts')}
                      </Button>
                      <div className="space-y-1.5">
                        <h2 ref={headingRef} tabIndex={-1} className="text-lg font-medium break-all outline-none">
                          {account.email}
                        </h2>
                        <AccountBadges account={account} />
                        <p className="text-sm text-muted-foreground">
                          {[lastActive(account, now), createdOn(account, now)].filter(Boolean).join(' · ')}
                        </p>
                      </div>
                      <div className="flex gap-2">
                        {account.locked && (
                          <Button
                            size="sm"
                            className="max-md:h-11"
                            onClick={() => setAction({ kind: 'unlock', account })}
                          >
                            {accountActionLabels.unlock()}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          className="max-md:h-11"
                          onClick={() => setAction({ kind: 'reset', account })}
                        >
                          {accountActionLabels.reset()}
                        </Button>
                        <DropdownMenu>
                          <DropdownMenuTrigger
                            render={
                              <Button
                                size="sm"
                                variant="outline"
                                className="max-md:h-11 max-md:w-11 max-md:px-0"
                                aria-label={t('More actions')}
                              />
                            }
                          >
                            <MoreHorizontal aria-hidden="true" className="md:hidden" />
                            <span className="max-md:hidden">{t('More')}</span>
                            <ChevronDown aria-hidden="true" className="max-md:hidden" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-52">
                            <DropdownMenuItem onClick={() => setAction({ kind: 'rename', account })}>
                              {accountActionLabels.rename()}
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => setAction({ kind: 'signout', account })}>
                              {accountActionLabels.signout()}
                            </DropdownMenuItem>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              disabled={lastAdmin}
                              onClick={() => setAction({ kind: 'remove', account })}
                            >
                              {accountActionLabels.remove()}
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                      {lastAdmin && (
                        <p className="text-sm text-muted-foreground">
                          {t('The last administrator cannot be deleted.')}
                        </p>
                      )}
                      <AccountReport key={`${account.id}:${version}`} id={account.id} />
                    </section>
                  )}
                </div>
              </>
            )}
          </>
        )}
      </main>
      {action && (
        <ActionDialog
          action={action}
          self={!!action.account && action.account.id === me?.id}
          hasPassword={hasPassword}
          canSignIn={me?.can_sign_out ?? false}
          close={() => setAction(null)}
          refresh={() => setVersion((n) => n + 1)}
        />
      )}
    </div>
  )
}

// The dialogs carry a long email and a password: keep the text left-aligned on narrow screens too.
const leftHeader = 'place-items-start text-left'

function lastActive(a: Account, now: number) {
  return a.last_seen_at
    ? t('Active {when}', { when: relativeTime(a.last_seen_at, now, lang) })
    : t('No recorded activity')
}

function createdOn(a: Account, now: number) {
  return a.created_at ? t('Created {date}', { date: shortDate(a.created_at, now, lang) }) : ''
}

/** The role as a quiet tag, then the states that need action. The list shows only the most pressing state. */
function AccountBadges({ account: a, compact = false }: { account: Account; compact?: boolean }) {
  const first = attention(a)
  if (!a.is_admin && !first) return null
  const states = compact
    ? first
      ? [first]
      : []
    : (['locked', 'unconfirmed', 'nopassword'] as const).filter((k) => inState(a, k))
  return (
    <span className={cn('flex gap-1', compact ? 'shrink-0' : 'flex-wrap')}>
      {a.is_admin && <Badge variant="secondary">{t('Administrator')}</Badge>}
      {states.map((k) => (
        <Badge key={k} variant={k === 'locked' ? 'destructive' : 'warning'}>
          {k === 'locked' ? t('Locked') : k === 'unconfirmed' ? t('Unconfirmed email') : t('No password')}
        </Badge>
      ))}
    </span>
  )
}

const periods: { value: UsagePeriod; label: () => string }[] = [
  { value: 'month', label: () => t('This month') },
  { value: 'days30', label: () => t('Last 30 days') },
  { value: 'all', label: () => t('All time') },
]

function AccountReport({ id }: { id: string }) {
  const [report, setReport] = useState<Report | null>(null)
  // The period the figures on screen belong to; they are stale while it differs from `period`.
  const [shownPeriod, setShownPeriod] = useState<UsagePeriod>('month')
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [period, setPeriod] = useState<UsagePeriod>('month')
  const loading = !failed && shownPeriod !== period
  useEffect(() => {
    const controller = new AbortController()
    const query = new URLSearchParams({ id, since: String(periodStart(period, new Date())) })
    setFailed(false)
    api<Report>(`${accountsURL}/report?${query}`, { signal: controller.signal }).then(
      (r) => {
        setReport(r)
        setShownPeriod(period)
      },
      () => {
        if (!controller.signal.aborted) setFailed(true)
      },
    )
    return () => controller.abort()
  }, [id, period, attempt])

  const retry = (
    <Button size="sm" variant="outline" className="max-md:h-11" onClick={() => setAttempt(attempt + 1)}>
      {t('Retry')}
    </Button>
  )
  if (!report) {
    return failed ? (
      <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
        {t('Could not load account usage and storage.')}
        {retry}
      </div>
    ) : (
      <p role="status" className="text-sm text-muted-foreground">
        {t('Loading…')}
      </p>
    )
  }
  const number = new Intl.NumberFormat(lang)
  const tokens = (n: number) => (
    <dd className="shrink-0 text-right tabular-nums" title={t('{count} tokens', { count: number.format(n) })}>
      {t('{count} tokens', { count: compact(n, lang) })}
    </dd>
  )
  return (
    <div className="space-y-5 border-t pt-4">
      <section className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-medium">{t('AI usage')}</h3>
          <Segmented
            label={t('Period')}
            value={period}
            onChange={(v) => setPeriod(v as UsagePeriod)}
            options={periods.map((p) => ({ value: p.value, label: p.label() }))}
            className="max-w-full flex-none"
            optionClassName="max-md:min-h-11"
          />
        </div>
        {failed ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
            {t('Could not load account usage and storage.')}
            {retry}
          </div>
        ) : report.models.length ? (
          <dl aria-busy={loading} className={cn('divide-y text-sm transition-opacity', loading && 'opacity-50')}>
            {report.models.map((u) => (
              <div key={u.model} className="flex justify-between gap-3 py-2">
                <dt className="break-all">{u.model}</dt>
                {tokens(totalTokens(u))}
              </div>
            ))}
            {report.models.length > 1 && (
              <div className="flex justify-between gap-3 py-2 font-medium">
                <dt>{t('Total')}</dt>
                {tokens(report.models.reduce((n, u) => n + totalTokens(u), 0))}
              </div>
            )}
          </dl>
        ) : (
          <p aria-busy={loading} className={cn('text-sm text-muted-foreground', loading && 'opacity-50')}>
            {t('No AI requests in this period.')}
          </p>
        )}
      </section>
      <section className="space-y-2">
        <h3 className="font-medium">{t('Project disk space')}</h3>
        {report.projects.length ? (
          <dl className="divide-y text-sm">
            {report.projects.map((p) => (
              <div key={p.id} className="flex justify-between gap-3 py-2">
                <dt className="break-all">
                  {p.name}
                  {p.trashed && <span className="ml-1.5 text-muted-foreground">{t('(in trash)')}</span>}
                </dt>
                <dd
                  className="shrink-0 text-right tabular-nums"
                  title={t('{count} bytes', { count: number.format(p.bytes) })}
                >
                  {formatBytes(p.bytes, lang)}
                </dd>
              </div>
            ))}
            {report.projects.length > 1 && (
              <div className="flex justify-between gap-3 py-2 font-medium">
                <dt>{t('Total')}</dt>
                <dd className="shrink-0 text-right tabular-nums">
                  {formatBytes(
                    report.projects.reduce((n, p) => n + p.bytes, 0),
                    lang,
                  )}
                </dd>
              </div>
            )}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">{t('This account has no projects.')}</p>
        )}
      </section>
    </div>
  )
}

function successText(action: Action, newEmail: string) {
  switch (action.kind) {
    case 'unlock':
      return t('Lockout cleared for {email}', { email: action.account.email })
    case 'signout':
      return t('Sessions ended for {email}', { email: action.account.email })
    case 'remove':
      return t('Account deleted: {email}', { email: action.account.email })
    case 'rename':
      return t('Email changed to {email}', { email: newEmail })
    case 'unlock_all':
      return t('All lockouts cleared')
    default:
      return t('Account administration action completed.')
  }
}

function ActionDialog({
  action,
  self,
  hasPassword,
  canSignIn,
  close,
  refresh,
}: {
  action: Action
  self: boolean
  hasPassword: boolean
  canSignIn: boolean
  close: () => void
  refresh: () => void
}) {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [password, setPassword] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [target, setTarget] = useState('')
  const needsEmail = action.kind === 'rename' || action.kind === 'add'
  const sensitive =
    action.kind === 'reset' || action.kind === 'rename' || (action.kind === 'remove' && action.account.is_admin)
  const title =
    action.kind === 'add'
      ? t('Add account')
      : action.kind === 'unlock_all'
        ? t('Clear all lockouts')
        : accountActionLabels[action.kind]()
  const description =
    action.kind === 'add'
      ? t('Create an account and generate its first password.')
      : action.kind === 'unlock_all'
        ? t('Clear failed sign-in attempts for every account and network address.')
        : actionDescriptions[action.kind](action.account.email)

  function done() {
    setPassword('')
    close()
    if (
      self &&
      (action.kind === 'remove' ||
        action.kind === 'signout' ||
        action.kind === 'reset' ||
        (action.kind === 'rename' && email.trim().toLowerCase() !== action.account.email))
    ) {
      void reloadTo('/')
      return
    }
    refresh()
  }

  async function copyPassword() {
    try {
      await navigator.clipboard.writeText(password)
      toast.success(t('Password copied.'))
    } catch {
      toast.error(t('Could not copy the password. Select it to copy it manually.'))
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    try {
      const result = await api<{ password?: string }>(accountsURL, {
        method: 'POST',
        body: {
          action: action.kind,
          id: action.account?.id,
          email,
          confirmed: true,
          password: currentPassword || undefined,
        },
      })
      if (result.password) {
        setTarget(action.kind === 'add' ? email.trim().toLowerCase() : action.account!.email)
        setPassword(result.password)
      } else {
        toast.success(successText(action, email.trim().toLowerCase()))
        done()
      }
    } catch (error) {
      const kind = error instanceof RequestError ? error.error.kind : ''
      if (kind === 'account_removal_partial') {
        toast.error(errorText(error))
        close()
        refresh()
        return
      }
      switch (kind) {
        case 'admin_account_exists':
          toast.error(t('An account already has this email address.'))
          break
        case 'admin_invalid_email':
          toast.error(t('Enter a valid email address.'))
          break
        case 'admin_account_busy':
          toast.error(t('The account’s projects are changing. Try again when they are ready.'))
          break
        case 'reauth_required':
          toast.error(
            canSignIn
              ? t('Sign in again and retry this action within 10 minutes.')
              : t('Ask the server operator to perform this action.'),
          )
          break
        case 'wrong_password':
        case 'too_many_attempts':
        case 'last_admin':
          toast.error(errorText(error))
          break
        default:
          toast.error(t('Could not complete this action.'))
      }
    } finally {
      setCurrentPassword('')
      setBusy(false)
    }
  }

  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) {
          if (password) done()
          else close()
        }
      }}
    >
      <AlertDialogContent>
        {password ? (
          <>
            <AlertDialogHeader className={leftHeader}>
              <AlertDialogTitle className="[overflow-wrap:anywhere]">
                {t('New password for {email}', { email: target })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t(
                  'Copy this password before closing. It is shown only once. Share it privately with the account holder.',
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <Input
              readOnly
              className="font-mono"
              value={password}
              aria-label={t('Generated password')}
              onFocus={(e) => e.currentTarget.select()}
            />
            <AlertDialogFooter>
              <Button variant="outline" onClick={done}>
                {t('Done')}
              </Button>
              <Button onClick={copyPassword}>{t('Copy password')}</Button>
            </AlertDialogFooter>
          </>
        ) : (
          <form onSubmit={submit} className="grid gap-5">
            <AlertDialogHeader className={leftHeader}>
              <AlertDialogTitle>{action.kind === 'remove' ? t('Delete this account?') : title}</AlertDialogTitle>
              <AlertDialogDescription>{description}</AlertDialogDescription>
            </AlertDialogHeader>
            {needsEmail && (
              <label className="grid gap-2 text-sm">
                {t('Email')}
                <Input
                  type="email"
                  autoComplete="off"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
            )}
            {sensitive && hasPassword && (
              <label className="grid gap-2 text-sm">
                {t('Current password')}
                <Input
                  type="password"
                  autoComplete="current-password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                />
              </label>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={busy}>{t('Cancel')}</AlertDialogCancel>
              <Button type="submit" disabled={busy} variant={action.kind === 'remove' ? 'destructive' : 'default'}>
                {busy && <Loader2 aria-hidden="true" className="animate-spin" />}
                {title}
              </Button>
            </AlertDialogFooter>
          </form>
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}
