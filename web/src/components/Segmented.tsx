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
  return (
    <div
      className={cn('relative grid min-w-0 flex-1 rounded-lg bg-foreground/[0.06] p-0.5 text-xs', className)}
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
      role="tablist"
      aria-label={label}
    >
      <span
        className="absolute inset-y-0.5 left-0.5 rounded-md bg-background shadow-xs transition-transform duration-200 ease-out"
        style={{ width: `calc((100% - 4px) / ${options.length})`, transform: `translateX(${index * 100}%)` }}
        aria-hidden
      />
      {options.map((o) => (
        <button
          key={o.value}
          role="tab"
          aria-selected={o.value === value}
          title={o.label}
          className={cn(
            'relative flex min-w-0 items-center justify-center gap-1 px-2 py-1 font-medium transition-colors duration-150',
            o.value === value ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
            optionClassName,
          )}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <o.icon className="size-3.5 shrink-0" aria-hidden />}
          <span className="truncate">{o.label}</span>
        </button>
      ))}
    </div>
  )
}
