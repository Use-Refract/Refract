import type { Completion } from '@codemirror/autocomplete'
import { type FileEntry, readFile } from '@/api'
import type { ImageCompletion } from './completion'
import { pdfjs } from './pdfjs'

// Small pictures of the project's images, for the completion list.

const box = { width: 240, height: 180 } // CSS pixels of the large preview; the list scales it down
const maxSize = 20 << 20 // larger files show as an icon: reading them would take longer than choosing
const maxPixels = 50e6 // the same for images that would take hundreds of megabytes once decoded
const atOnce = 2

// The size that fits the box, at the screen's density, without enlarging past it.
function fit(width: number, height: number) {
  const scale = Math.min(box.width / width, box.height / height) * Math.min(window.devicePixelRatio || 1, 2)
  return { scale, width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

function canvasOf(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  return canvas
}

async function drawPdf(blob: Blob) {
  const loading = pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) })
  try {
    const page = await (await loading.promise).getPage(1)
    const natural = page.getViewport({ scale: 1 })
    const size = fit(natural.width, natural.height)
    const canvas = canvasOf(size.width, size.height)
    await page.render({ canvas, viewport: page.getViewport({ scale: size.scale }) }).promise
    return canvas
  } finally {
    void loading.destroy()
  }
}

async function drawImage(blob: Blob) {
  const image = new Image()
  const url = URL.createObjectURL(blob)
  try {
    await new Promise((resolve, reject) => {
      image.onload = resolve
      image.onerror = reject
      image.src = url
    })
    if (image.naturalWidth * image.naturalHeight > maxPixels) return null
    await image.decode() // off the main thread
    const size = fit(image.naturalWidth, image.naturalHeight)
    const canvas = canvasOf(size.width, size.height)
    canvas.getContext('2d')!.drawImage(image, 0, 0, size.width, size.height)
    return canvas
  } finally {
    URL.revokeObjectURL(url)
  }
}

/** Draws each image once per version of the file, a few at a time, and only when it is asked for. */
export class Thumbnails {
  private drawn = new Map<string, { version: string; picture: Promise<HTMLCanvasElement | null> }>()
  private waiting: (() => void)[] = []
  private running = 0
  private seen: IntersectionObserver | undefined
  private onSeen = new WeakMap<Element, () => void>()

  constructor(
    private projectId: string,
    private files: () => FileEntry[],
  ) {}

  private get(path: string): Promise<HTMLCanvasElement | null> {
    const file = this.files().find((f) => f.path === path)
    if (file && file.size > maxSize) return Promise.resolve(null)
    const version = file ? `${file.mtime}-${file.size}` : ''
    const known = this.drawn.get(path)
    if (known?.version === version) return known.picture
    const picture = this.turn(async () => {
      const read = await readFile(this.projectId, path)
      // A PDF without compressed streams is plain ASCII, and arrives as text.
      const blob = read.text ? new Blob([read.content]) : read.blob
      return /\.pdf$/i.test(path) ? drawPdf(blob) : drawImage(blob)
    }).catch(() => null)
    this.drawn.set(path, { version, picture })
    return picture
  }

  private async turn<T>(work: () => Promise<T>): Promise<T> {
    if (this.running >= atOnce) await new Promise<void>((next) => this.waiting.push(next))
    else this.running++
    try {
      return await work()
    } finally {
      const next = this.waiting.shift()
      if (next) next()
      else this.running--
    }
  }

  private fill(host: HTMLElement, path: string) {
    void this.get(path).then((picture) => {
      if (!picture) {
        host.classList.add('cm-figure-none')
        return
      }
      const copy = canvasOf(picture.width, picture.height)
      copy.getContext('2d')!.drawImage(picture, 0, 0)
      host.replaceChildren(copy)
    })
  }

  /** The small picture before an image's name in the list, drawn once its row is in view. */
  row = (completion: Completion): Node | null => {
    const path = (completion as Partial<ImageCompletion>).image
    if (!path) return null
    const host = document.createElement('span')
    host.className = 'cm-figure-thumbnail'
    host.setAttribute('aria-hidden', 'true')
    this.seen ??= new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue
        this.seen!.unobserve(target)
        this.onSeen.get(target)?.()
      }
    })
    this.onSeen.set(host, () => this.fill(host, path))
    this.seen.observe(host)
    return host
  }

  /** The large picture beside the list, for the chosen image. */
  preview = (path: string) => () => {
    const host = document.createElement('div')
    host.className = 'cm-figure-preview'
    host.setAttribute('aria-hidden', 'true')
    this.fill(host, path)
    return host
  }
}
