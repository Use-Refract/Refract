// pdf.js as every part of the app must load it: this build, after the polyfills, with its worker.
// The legacy build: the default one needs the newest browsers (Uint8Array.prototype.toHex
// is Chrome 140, Safari 18.2), and without them every PDF fails to load. The Mac app runs
// on the system WebKit from macOS 13, and `refract local` opens whatever browser is there.
// The legacy build still needs Promise.withResolvers and ArrayBuffer transferToFixedLength (Safari
// 17.4; macOS 13 has 16.4–16.6): the polyfills come first, here and in the worker.
import './pdfjs-polyfills'
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from './pdf.worker?worker&url'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

export { pdfjs }
