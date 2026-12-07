import { useEffect, useRef } from 'react'
import { GitCompare, AlertTriangle, X } from 'lucide-react'
import { basicSetup } from 'codemirror'
import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { MergeView } from '@codemirror/merge'
import { Button } from '@/components/ui/button'
import { latex } from '@/lib/editor'
import { t } from '@/lib/i18n'

/** Shown over a file whose save was refused because it changed elsewhere: nothing is lost until one is chosen. */
export function ConflictBar({
  comparing,
  onCompare,
  onKeepMine,
  onUseTheirs,
}: {
  comparing: boolean
  onCompare: () => void
  onKeepMine: () => void
  onUseTheirs: () => void
}) {
  return (
    <div
      role="alert"
      data-testid="conflict-bar"
      className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-warning/40 bg-warning/10 px-3 py-2 text-sm"
    >
      <p className="flex min-w-[18rem] flex-1 items-start gap-2">
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
        <span className="min-w-0">
          <span className="block font-medium">
            {t('This file changed elsewhere (another tab, a pull or a restore).')}
          </span>
          <span className="block text-xs text-muted-foreground">
            {t('Your text is kept here; nothing is saved until you choose.')}
          </span>
        </span>
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" aria-pressed={comparing} onClick={onCompare}>
          <GitCompare /> {t('Compare')}
        </Button>
        <Button size="sm" variant="outline" onClick={onKeepMine}>
          {t('Keep mine')}
        </Button>
        <Button size="sm" variant="outline" onClick={onUseTheirs}>
          {t('Use the other version')}
        </Button>
      </div>
    </div>
  )
}

/** Mine and theirs side by side, read-only, with the differences marked. */
export function ConflictCompare({ mine, theirs, onClose }: { mine: string; theirs: string; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const side = (doc: string) => ({
      doc,
      extensions: [basicSetup, latex, EditorState.readOnly.of(true), EditorView.editable.of(false)],
    })
    const view = new MergeView({
      a: side(mine),
      b: side(theirs),
      parent: host.current!,
      collapseUnchanged: { margin: 3, minSize: 6 },
    })
    return () => view.destroy()
  }, [mine, theirs])
  return (
    <div className="absolute inset-0 z-10 flex flex-col bg-background" data-testid="conflict-compare">
      <div className="flex h-9 shrink-0 items-center border-b text-xs text-muted-foreground">
        <span className="flex-1 px-3 font-medium">{t('Your version (not saved)')}</span>
        <span className="flex-1 border-l px-3 font-medium">{t('The other version (on the server)')}</span>
        <Button size="icon-sm" variant="ghost" className="mr-1" onClick={onClose} aria-label={t('Close comparison')}>
          <X />
        </Button>
      </div>
      <div ref={host} className="conflict-merge min-h-0 flex-1 overflow-hidden" />
    </div>
  )
}
