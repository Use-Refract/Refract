// What pdf.js's legacy build calls without polyfilling, for the system WebKit of macOS 13 and
// 14 (Safari 16.4–17.3), where the Mac app runs. Imported before pdf.js, on the page and in
// its worker (lib/pdf.worker.ts).

// Safari 17.4+, Chrome 119+. pdf.js creates one for every document, so without it no PDF loads.
export function promiseWithResolvers<T>(this: PromiseConstructor) {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new this<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

if (typeof (Promise as { withResolvers?: unknown }).withResolvers !== 'function') {
  Object.defineProperty(Promise, 'withResolvers', {
    value: promiseWithResolvers,
    configurable: true,
    writable: true,
  })
}

// Safari 17.4+, Chrome 114+. The worker shrinks its buffers with it while it reads a page's
// fonts and content; without it pdf.js drops the error and draws an empty page.
export function arrayBufferTransfer(this: ArrayBuffer, length?: number): ArrayBuffer {
  const size = length === undefined ? this.byteLength : Math.max(0, Math.trunc(Number(length)) || 0)
  // Same size: move it (the original is detached, as the built-in does) instead of copying.
  if (size === this.byteLength && typeof structuredClone === 'function') {
    return structuredClone(this, { transfer: [this] })
  }
  const out = new ArrayBuffer(size)
  new Uint8Array(out).set(new Uint8Array(this, 0, Math.min(size, this.byteLength)))
  return out
}

for (const name of ['transfer', 'transferToFixedLength']) {
  if (typeof (ArrayBuffer.prototype as unknown as Record<string, unknown>)[name] !== 'function') {
    Object.defineProperty(ArrayBuffer.prototype, name, {
      value: arrayBufferTransfer,
      configurable: true,
      writable: true,
    })
  }
}
