import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nativeEditorBounds, nativeTextChange } from './native-editor.ts'

test('native edits replace only the changed range in UTF-16', () => {
  const old = '😀 hello world'
  const edit = nativeTextChange(old, { baseText: old, text: '😀 hello Swift' })
  assert.deepEqual(edit, { from: 9, to: 14, insert: 'Swift' })
})

test('native edits with a stale base cannot overwrite a web edit', () => {
  assert.equal(nativeTextChange('newer content', { baseText: 'old content', text: 'native content' }), null)
})

test('sequential native edits are accepted against their latest acknowledged base', () => {
  const first = nativeTextChange('a', { baseText: 'a', text: 'ab' })
  const second = nativeTextChange('ab', { baseText: 'ab', text: 'abc' })
  assert.deepEqual(first, { from: 1, to: 1, insert: 'b' })
  assert.deepEqual(second, { from: 2, to: 2, insert: 'c' })
})

test('the floating assistant leaves the source panel active above it', () => {
  const editor = { left: 20, right: 320, top: 40, bottom: 500 }
  const assistant = { left: 250, right: 300, top: 420, bottom: 480 }
  const viewport = { width: 350, height: 500 }
  assert.deepEqual(nativeEditorBounds(editor, assistant, viewport), { x: 20, y: 40, width: 300, height: 380 })
  assert.deepEqual(nativeEditorBounds(editor, undefined, viewport), { x: 20, y: 40, width: 300, height: 460 })
})
