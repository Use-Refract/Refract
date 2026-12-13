import type { CSSProperties } from 'react'
import type { LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

// Switch between a few options with a sliding thumb (transform only: cheap and interruptible).
export function Segmented({
  value,
  onChange,
  options,
  label,
  className,
  optionClassName,
}: {
  value: string
  onChange: (v: string) => void
  options: { value: string; label: string; icon?: LucideIcon }[]
  label?: string
  className?: string
  optionClassName?: string
}) {
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  )
  const n = options.length
  // With an icon on every option, a control too narrow for every label (about 5.5rem each, the
  // longest Spanish one) keeps the active label and shows only the icon of the others, instead of
  // cutting every label off. Their tooltip and aria-label keep the name. The thumb keeps one width
  // there too, so it still moves by transform only.
  const w = wide[n]
  const compact = !!w && options.every((o) => o.icon)
  const grid = (
    <div
      className={cn(
        'relative grid min-w-0 flex-1 rounded-lg bg-foreground/[0.06] p-0.5 text-xs',
        compact ? cn('[grid-template-columns:var(--seg-cols)]', w.grid) : className,
      )}
      style={
        compact
          ? ({
              '--seg-cols': options.map((_, i) => (i === index ? 'minmax(0, 1fr)' : 'auto')).join(' '),
              '--seg-cols-wide': `repeat(${n}, minmax(0, 1fr))`,
              '--seg-w': `calc(100% - 4px - ${(n - 1) * ICON_ONLY}px)`,
              '--seg-x': `${index * ICON_ONLY}px`,
              '--seg-w-wide': `calc((100% - 4px) / ${n})`,
              '--seg-x-wide': `${index * 100}%`,
            } as CSSProperties)
          : { gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }
      }
      role="tablist"
      aria-label={label}
    >
      <span
        className={cn(
          'absolute inset-y-0.5 left-0.5 rounded-md bg-background shadow-xs transition-transform duration-200 ease-out',
          compact && cn('w-(--seg-w) translate-x-(--seg-x)', w.thumb),
        )}
        style={compact ? undefined : { width: `calc((100% - 4px) / ${n})`, transform: `translateX(${index * 100}%)` }}
        aria-hidden
      />
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={o.value === value}
          aria-label={compact ? o.label : undefined}
          title={o.label}
          className={cn(
            'relative flex min-w-0 items-center justify-center gap-1 px-2 py-1 font-medium transition-colors duration-150',
            compact && o.value !== value && cn('px-1.5', w.pad),
            o.value === value ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            optionClassName,
          )}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <o.icon className="size-3.5 shrink-0" aria-hidden />}
          <span className={cn('truncate', compact && o.value !== value && cn('hidden', w.label))}>{o.label}</span>
        </button>
      ))}
    </div>
  )
  // The container query measures the wrapper, which takes the place (and className) of the grid.
  return compact ? <div className={cn('@container flex min-w-0 flex-1', className)}>{grid}</div> : grid
}

// An option showing only its icon: px-1.5 on each side and the 14px icon.
const ICON_ONLY = 26

// From this container width every label fits (about 5.5rem each): the classes that switch to equal
// columns. Written out in full so Tailwind generates them.
const wide: Record<number, { grid: string; thumb: string; label: string; pad: string }> = {
  2: {
    grid: '@[11rem]:[grid-template-columns:var(--seg-cols-wide)]',
    thumb: '@[11rem]:w-(--seg-w-wide) @[11rem]:translate-x-(--seg-x-wide)',
    label: '@[11rem]:inline',
    pad: '@[11rem]:px-2',
  },
  3: {
    grid: '@[16.5rem]:[grid-template-columns:var(--seg-cols-wide)]',
    thumb: '@[16.5rem]:w-(--seg-w-wide) @[16.5rem]:translate-x-(--seg-x-wide)',
    label: '@[16.5rem]:inline',
    pad: '@[16.5rem]:px-2',
  },
  4: {
    grid: '@[22rem]:[grid-template-columns:var(--seg-cols-wide)]',
    thumb: '@[22rem]:w-(--seg-w-wide) @[22rem]:translate-x-(--seg-x-wide)',
    label: '@[22rem]:inline',
    pad: '@[22rem]:px-2',
  },
}
