import { foldedRanges, foldService, unfoldEffect } from '@codemirror/language'
import {
  type EditorState,
  EditorState as State,
  RangeSet,
  RangeValue,
  StateEffect,
  StateField,
  type Text,
} from '@codemirror/state'
import { EditorView, ViewPlugin, type ViewUpdate } from '@codemirror/view'
import { sectionLines } from './outline.ts'

// Folding for sections: basicSetup brings the gutter and the keys, this says what can be folded.

const reindexDelay = 150 // ms without an edit before the document is read again
const headingLine = /\\(?:part|chapter|(?:sub){0,2}section|paragraph)\*?\s*[[{]/

// Typing at the end of the heading stays out of the fold; typing at the end of the section goes in.
class Section extends RangeValue {
  startSide = 1
  endSide = 1
}
const section = new Section()

function findSections(doc: Text): RangeSet<Section> {
  return RangeSet.of(
    sectionLines(doc.toString()).map(({ line, last }) => section.range(doc.line(line).to, doc.line(last).to)),
    true,
  )
}

type Index = { sections: RangeSet<Section>; stale: boolean }
const setSections = StateEffect.define<RangeSet<Section>>()

// Finding the sections reads the whole document, so typing doesn't wait for it: an edit moves the
// known ones with the text, and the document is read again once the typing pauses.
const index = StateField.define<Index>({
  create: (state) => ({ sections: findSections(state.doc), stale: false }),
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setSections)) return { sections: e.value, stale: false }
    return tr.docChanged ? { sections: value.sections.map(tr.changes), stale: true } : value
  },
})

const reindexer = ViewPlugin.fromClass(
  class {
    private timer: ReturnType<typeof setTimeout> | undefined
    constructor(private view: EditorView) {
      // A tab left right after an edit.
      if (view.state.field(index).stale) this.schedule()
    }
    update(update: ViewUpdate) {
      if (update.docChanged) this.schedule()
    }
    destroy() {
      clearTimeout(this.timer)
    }
    private schedule() {
      clearTimeout(this.timer)
      this.timer = setTimeout(
        () => this.view.dispatch({ effects: setSections.of(findSections(this.view.state.doc)) }),
        reindexDelay,
      )
    }
  },
)

function sectionAt(sections: RangeSet<Section>, from: number, to: number) {
  let found: { from: number; to: number } | null = null
  sections.between(from, to, (a, b) => {
    if (a >= from && a <= to && b > to && b > (found?.to ?? 0)) found = { from: a, to: b }
  })
  return found
}

function foldableSection(state: EditorState, from: number, to: number) {
  if (!headingLine.test(state.doc.sliceString(from, to))) return null
  const { sections, stale } = state.field(index)
  // A heading just written or pasted isn't known yet, and the gutter only asks when the text changes.
  return sectionAt(sections, from, to) ?? (stale ? sectionAt(findSections(state.doc), from, to) : null)
}

/** Effects that open every fold hiding part of from–to. */
export function unfoldOver(state: EditorState, from: number, to: number): StateEffect<unknown>[] {
  const effects: StateEffect<unknown>[] = []
  foldedRanges(state).between(from, to, (a, b) => {
    if (a < to && b > from) effects.push(unfoldEffect.of({ from: a, to: b }))
  })
  return effects
}

// CodeMirror opens a fold when the cursor lands inside it. A match selected at the very end of the
// section leaves the cursor on the edge, which doesn't count as inside.
const openAtEdge = State.transactionExtender.of((tr) => {
  if (!tr.selection || tr.docChanged) return null
  const { anchor, head } = tr.selection.main
  const effects: StateEffect<unknown>[] = []
  foldedRanges(tr.startState).between(head, head, (a, b) => {
    if (b === head && anchor > a && anchor < b) effects.push(unfoldEffect.of({ from: a, to: b }))
  })
  return effects.length ? { effects } : null
})

export const sectionFolding = [index, reindexer, foldService.of(foldableSection), openAtEdge]
