import { type Extension, type Range as CmRange } from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { nonProseRanges, type Range } from './spelling'

const skip = Decoration.mark({ attributes: { spellcheck: 'false' } })

// Marks everything that isn't prose (see nonProseRanges) so the browser's spellchecker leaves it alone.
// The ranges are recomputed when the text changes and decorations are built for the visible part only.
// A rebuild yields the same spans for unchanged text, which CodeMirror keeps in the DOM, so the underlines stay put.
const plugin = ViewPlugin.fromClass(
  class {
    ranges: Range[]
    decorations: DecorationSet
    constructor(view: EditorView) {
      this.ranges = nonProseRanges(view.state.doc.toString())
      this.decorations = this.build(view.visibleRanges)
    }
    update(u: ViewUpdate) {
      if (u.docChanged) this.ranges = nonProseRanges(u.state.doc.toString())
      // The view's viewport is already the new one during an update.
      if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view.visibleRanges)
    }
    build(visible: readonly { from: number; to: number }[]): DecorationSet {
      const out: CmRange<Decoration>[] = []
      for (const { from, to } of visible) {
        for (const [a, b] of this.ranges) {
          if (b <= from) continue
          if (a >= to) break
          out.push(skip.range(Math.max(a, from), Math.min(b, to)))
        }
      }
      return Decoration.set(out, true)
    }
  },
  { decorations: (v) => v.decorations },
)

/** Browser spellcheck on the editor text in `lang`, off for LaTeX syntax. `on` false turns the browser's check off. */
export function spellcheck(on: boolean, lang: string): Extension {
  return [
    EditorView.contentAttributes.of({
      spellcheck: on ? 'true' : 'false',
      lang,
      autocorrect: 'off',
      autocapitalize: 'off',
    }),
    on ? plugin : [],
  ]
}
