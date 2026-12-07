import { useEffect, useMemo, useRef, useState } from 'react'
import { CaseSensitive, ChevronRight, FileText, Regex, WholeWord } from 'lucide-react'
import { Input } from '@/components/ui/input'
import { t, tn } from '@/lib/i18n'
import type { SearchMatch } from '@/lib/search'
import { cn } from '@/lib/utils'
import { MAX_FILE_BYTES, type useProjectSearch } from '@/hooks/useProjectSearch'

type Item = { kind: 'file'; path: string; count: number; collapsed: boolean } | { kind: 'match'; m: SearchMatch }

const itemKey = (i: Item) => (i.kind === 'file' ? `f:${i.path}` : `m:${i.m.path}:${i.m.line}:${i.m.col}`)

// The sidebar's project search: input with toggles, results grouped by file.
// Focus stays in the input; ↑/↓ move through files and matches (aria-activedescendant).
export default function Search({
  search,
  onOpen,
  focusSignal,
}: {
  search: ReturnType<typeof useProjectSearch>
  onOpen: (m: SearchMatch) => void
  focusSignal: number // changes when ⇧⌘F asks for the input
}) {
  const { options, set, result, status } = search
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set())
  // The active item is remembered by key, so results refreshing under it (files still loading, a save) keep it.
  const [activeKey, setActiveKey] = useState('')

  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [focusSignal])

  const items = useMemo(() => {
    const counts = new Map(result.counts.map((c) => [c.path, c.count]))
    const out: Item[] = []
    let path = ''
    for (const m of result.matches) {
      if (m.path !== path) {
        path = m.path
        out.push({ kind: 'file', path, count: counts.get(path) ?? 0, collapsed: collapsed.has(path) })
      }
      if (!collapsed.has(path)) out.push({ kind: 'match', m })
    }
    return out
  }, [result, collapsed])

  const active = items.findIndex((i) => itemKey(i) === activeKey)
  useEffect(() => {
    list.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active])

  const toggle = (path: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (!next.delete(path)) next.add(path)
      return next
    })
  const activate = (item: Item | undefined) => {
    if (!item) return
    if (item.kind === 'file') toggle(item.path)
    else onOpen(item.m)
  }

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return
      e.preventDefault()
      const step = e.key === 'ArrowDown' ? 1 : -1
      const next = active < 0 ? (step > 0 ? 0 : items.length - 1) : (active + step + items.length) % items.length
      setActiveKey(itemKey(items[next]))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      activate(items[active] ?? items.find((i) => i.kind === 'match'))
    } else if (e.key === 'Escape' && options.query) {
      e.preventDefault()
      set({ query: '' })
    }
  }

  const total = result.matches.length + result.more
  const files = result.counts.length
  const searching = options.query !== ''
  let summary = ''
  if (result.error) summary = ''
  else if (searching && total)
    summary = `${tn(total, '{n} result', '{n} results')} · ${tn(files, 'in {n} file', 'in {n} files')}`
  else if (searching && !status.loading) summary = t('No results')

  const toggles = [
    { key: 'caseSensitive', label: t('Match case'), icon: CaseSensitive },
    { key: 'wholeWord', label: t('Match whole word'), icon: WholeWord },
    { key: 'regex', label: t('Use regular expression'), icon: Regex },
  ] as const

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="px-2 pb-1">
        <div className="relative">
          <Input
            ref={input}
            value={options.query}
            onChange={(e) => set({ query: e.target.value })}
            onKeyDown={onKeyDown}
            placeholder={t('Search in project')}
            aria-label={t('Search in project')}
            aria-controls="search-results"
            aria-activedescendant={active >= 0 ? `search-item-${active}` : undefined}
            aria-invalid={result.error && !result.timeout ? true : undefined}
            aria-describedby="search-status"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            className="h-8 pr-[4.75rem] text-sm"
          />
          <div className="absolute inset-y-0 right-1 flex items-center gap-px">
            {toggles.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={options[key]}
                className={cn(
                  'flex size-6 items-center justify-center rounded-md transition-colors duration-100 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none',
                  options[key]
                    ? 'bg-foreground/10 text-foreground'
                    : 'text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground',
                )}
                onClick={() => {
                  set({ [key]: !options[key] })
                  input.current?.focus()
                }}
              >
                <Icon className="size-4" aria-hidden />
              </button>
            ))}
          </div>
        </div>
        <p
          id="search-status"
          role="status"
          className={cn('mt-1.5 min-h-4 px-1 text-xs', result.error ? 'text-destructive' : 'text-muted-foreground')}
        >
          {result.timeout
            ? `${result.error}${options.regex ? ` ${t('Try a simpler regular expression.')}` : ''}`
            : result.error
              ? `${t('Invalid regular expression')}: ${result.error}`
              : summary}
          {status.loading && (
            <span className="tabular-nums">
              {summary ? ' · ' : ''}
              {t('Reading files… {loaded}/{total}', { loaded: status.loaded, total: status.total })}
            </span>
          )}
        </p>
      </div>

      <div
        id="search-results"
        ref={list}
        role="tree"
        aria-label={t('Search results')}
        className="min-h-0 flex-1 overflow-auto px-2 pb-2"
      >
        {items.map((item, i) =>
          item.kind === 'file' ? (
            <div
              key={`f:${item.path}`}
              id={`search-item-${i}`}
              role="treeitem"
              aria-level={1}
              aria-expanded={!item.collapsed}
              aria-selected={i === active}
              data-active={i === active}
              title={item.path}
              className={cn(
                'mt-1 flex cursor-pointer items-center gap-1 rounded-md px-1 py-1 text-sm transition-colors duration-100 first:mt-0',
                i === active ? 'bg-foreground/[0.07]' : 'hover:bg-foreground/[0.04]',
              )}
              onClick={() => {
                setActiveKey(itemKey(item))
                toggle(item.path)
                input.current?.focus()
              }}
            >
              <ChevronRight
                className={cn(
                  'size-3.5 shrink-0 text-muted-foreground transition-transform duration-150',
                  !item.collapsed && 'rotate-90',
                )}
                aria-hidden
              />
              <FileText className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="min-w-0 flex-1 truncate font-medium">
                {item.path.split('/').pop()}
                {item.path.includes('/') && (
                  <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                    {item.path.slice(0, item.path.lastIndexOf('/'))}
                  </span>
                )}
              </span>
              <span className="shrink-0 rounded-full bg-foreground/[0.07] px-1.5 text-xs text-muted-foreground tabular-nums">
                {item.count}
              </span>
            </div>
          ) : (
            <div
              key={`m:${item.m.path}:${item.m.line}:${item.m.col}`}
              id={`search-item-${i}`}
              role="treeitem"
              aria-level={2}
              aria-selected={i === active}
              data-active={i === active}
              title={`${item.m.path}:${item.m.line}`}
              className={cn(
                'flex cursor-pointer items-baseline gap-2 rounded-md py-[3px] pr-2 pl-7 text-xs transition-colors duration-100',
                i === active ? 'bg-foreground/[0.07]' : 'hover:bg-foreground/[0.04]',
              )}
              onClick={() => {
                setActiveKey(itemKey(item))
                onOpen(item.m)
              }}
            >
              <span className="w-7 shrink-0 text-right text-muted-foreground tabular-nums" aria-hidden>
                {item.m.line}
              </span>
              <Preview m={item.m} />
            </div>
          ),
        )}
        {result.more > 0 && (
          <p className="px-2 py-2 text-xs text-muted-foreground">
            {tn(
              result.more,
              '{n} more result not shown. Narrow the search.',
              '{n} more results not shown. Narrow the search.',
            )}
          </p>
        )}
        {status.skipped > 0 && (
          <p className="px-2 py-2 text-xs text-muted-foreground">
            {tn(
              status.skipped,
              '{n} file over {size} MB was not searched.',
              '{n} files over {size} MB were not searched.',
              {
                size: MAX_FILE_BYTES / (1024 * 1024),
              },
            )}
          </p>
        )}
        {!searching && (
          <p className="px-2 py-2 text-xs text-muted-foreground">
            {t('Searches the text files of this project, including unsaved edits.')}
          </p>
        )}
      </div>
    </div>
  )
}

function Preview({ m }: { m: SearchMatch }) {
  const { preview, at, shown } = m
  return (
    <span className="min-w-0 flex-1 truncate whitespace-pre text-foreground/80">
      {preview.slice(0, at)}
      <mark className="rounded-[3px] bg-warning/35 px-px text-foreground">{preview.slice(at, at + shown)}</mark>
      {preview.slice(at + shown)}
    </span>
  )
}
