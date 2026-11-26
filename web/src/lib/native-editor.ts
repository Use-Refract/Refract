import type { EditorView } from '@codemirror/view'

type Handler = { postMessage: (message: unknown) => void }
type NativeWindow = Window & {
  webkit?: { messageHandlers?: { refractNativeEditor?: Handler } }
}

export type NativeEditorEvent = {
  type: 'change' | 'selection' | 'command'
  id: string
  path: string
  text?: string
  baseText?: string
  from?: number
  to?: number
  command?: string
}

/** Convert a native snapshot to a CodeMirror edit only when its base is still current. */
export function nativeTextChange(
  oldText: string,
  event: Pick<NativeEditorEvent, 'text' | 'baseText'>,
): { from: number; to: number; insert: string } | null {
  if (event.baseText !== oldText || typeof event.text !== 'string') return null
  const text = event.text
  let from = 0
  while (from < oldText.length && from < text.length && oldText[from] === text[from]) from++
  let oldEnd = oldText.length
  let newEnd = text.length
  while (oldEnd > from && newEnd > from && oldText[oldEnd - 1] === text[newEnd - 1]) {
    oldEnd--
    newEnd--
  }
  return { from, to: oldEnd, insert: text.slice(from, newEnd) }
}

type Edges = Pick<DOMRectReadOnly, 'left' | 'right' | 'top' | 'bottom'>

export function nativeEditorBounds(
  bounds: Edges,
  assistant: Edges | undefined,
  viewport: { width: number; height: number },
) {
  const x = Math.max(0, bounds.left)
  const y = Math.max(0, bounds.top)
  const right = Math.min(viewport.width, bounds.right)
  let bottom = Math.min(viewport.height, bounds.bottom)
  if (assistant && assistant.right > x && assistant.left < right && assistant.bottom > y && assistant.top < bottom) {
    bottom = assistant.top
  }
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null
}

type Callbacks = {
  projectId: string
  path: () => string
  readOnly: () => boolean
  hidden: () => boolean
  floatingAssistant: () => DOMRect | undefined
  receive: (event: NativeEditorEvent) => boolean
}

/** Keeps a native view positioned over the current editor when the desktop app offers it. */
export function attachNativeEditor(host: HTMLElement, view: EditorView, callbacks: Callbacks) {
  const handler = (window as NativeWindow).webkit?.messageHandlers?.refractNativeEditor
  if (!handler) return null

  const id = crypto.randomUUID()
  let frame = 0
  let stopped = false
  let shown = false
  let previous = ''
  const originalOpacity = view.dom.style.opacity
  const originalPointerEvents = view.dom.style.pointerEvents

  const hide = () => {
    if (!shown) return
    handler.postMessage({ type: 'hide', id, projectId: callbacks.projectId })
    shown = false
    previous = ''
    view.dom.style.opacity = originalOpacity
    view.dom.style.pointerEvents = originalPointerEvents
    view.dom.removeAttribute('aria-hidden')
  }

  const sync = () => {
    frame = 0
    if (stopped) return
    const rect = nativeEditorBounds(host.getBoundingClientRect(), callbacks.floatingAssistant(), {
      width: window.innerWidth,
      height: window.innerHeight,
    })
    const dialog = document.querySelector(
      '[role="dialog"]:not([data-ending-style]), [role="alertdialog"]:not([data-ending-style]), [role="menu"]:not([data-ending-style])',
    )
    if (!host.isConnected || callbacks.hidden() || dialog || !rect) {
      hide()
      return
    }
    const { from, to } = view.state.selection.main
    const message = {
      type: 'sync',
      id,
      projectId: callbacks.projectId,
      path: callbacks.path(),
      text: view.state.doc.toString(),
      selection: { from, to },
      rect,
      readOnly: callbacks.readOnly(),
      focus: view.hasFocus,
    }
    const serialized = JSON.stringify(message)
    if (serialized !== previous) {
      handler.postMessage(message)
      previous = serialized
    }
    if (!shown) {
      view.dom.style.opacity = '0'
      view.dom.style.pointerEvents = 'none'
      view.dom.setAttribute('aria-hidden', 'true')
      shown = true
    }
  }

  const schedule = () => {
    if (!frame && !stopped) frame = requestAnimationFrame(sync)
  }
  const receive = (raw: Event) => {
    const event = (raw as CustomEvent<NativeEditorEvent>).detail
    if (event && event.id === id && callbacks.receive(event)) raw.preventDefault()
  }
  const resize = new ResizeObserver(schedule)
  resize.observe(host)
  const mutations = new MutationObserver(schedule)
  mutations.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['data-state', 'data-ending-style', 'aria-hidden', 'style', 'class'],
  })
  window.addEventListener('refract-native-editor', receive)
  window.addEventListener('resize', schedule)
  window.addEventListener('scroll', schedule, true)
  schedule()

  return {
    schedule,
    destroy() {
      stopped = true
      cancelAnimationFrame(frame)
      resize.disconnect()
      mutations.disconnect()
      window.removeEventListener('refract-native-editor', receive)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', schedule, true)
      hide()
    },
  }
}
