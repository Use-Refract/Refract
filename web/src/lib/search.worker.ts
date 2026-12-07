import { SearchIndex, type WorkerRequest, type WorkerResponse } from './search.ts'

// Holds the project's text files off the main thread; see search.ts.
const index = new SearchIndex()

self.onmessage = (e: MessageEvent<WorkerRequest>) => {
  const m = e.data
  switch (m.type) {
    case 'set':
      index.set(m.path, m.text)
      break
    case 'delete':
      index.delete(m.path)
      break
    case 'buffers':
      index.setBuffers(m.changed, m.open)
      break
    case 'clear':
      index.clear()
      break
    case 'search': {
      const reply: WorkerResponse = { type: 'result', id: m.id, result: index.search(m.options, m.mainFile) }
      self.postMessage(reply)
    }
  }
}
