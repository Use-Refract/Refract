// pdf.js's worker, after the same polyfills as the page: the worker has its own globals.
import './pdfjs-polyfills'
import 'pdfjs-dist/legacy/build/pdf.worker.min.mjs'
