// A scripted model server for the README screenshots (no network, no keys).
// /v1 answers as a local LM Studio (OpenAI-compatible) and /api/v1 as OpenRouter,
// whose models take a reasoning setting. The assistant reasons, edits main.tex
// and explains; a quick action gets its rewrite back as plain text.
import { createServer } from 'node:http'
import { direct, improved, reasoning, reply, rough, wordy } from './script.mjs'

const local = [{ id: 'gemma-3-27b' }, { id: 'gpt-oss-20b' }, { id: 'qwen3-32b' }]
const cloud = [
  { id: 'anthropic/claude-sonnet-4.5', name: 'Claude Sonnet 4.5' },
  { id: 'google/gemini-3-pro', name: 'Gemini 3 Pro' },
  { id: 'openai/gpt-5.1', name: 'GPT-5.1' },
].map((m) => ({ ...m, supported_parameters: ['tools', 'reasoning'] }))

const chunk = (delta, finish = null) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`

// The text of a message, whether a string or a list of parts.
const text = (content) => (typeof content === 'string' ? content : (content ?? []).map((p) => p.text ?? '').join(''))

createServer(async (req, res) => {
  if (req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return res.end(JSON.stringify({ data: req.url.startsWith('/api/') ? cloud : local }))
  }
  let body = ''
  for await (const part of req) body += part
  const { messages, tools } = JSON.parse(body)
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  if (!tools) {
    // A quick action: the selection is marked in the last message.
    const selection = text(messages.at(-1)?.content).match(/<selection>([\s\S]*?)<\/selection>/)?.[1] ?? ''
    res.write(chunk({ content: selection.trim() === rough ? improved : selection }, 'stop'))
  } else if (!messages.some((m) => m.role === 'tool')) {
    for (const part of reasoning.match(/.{1,24}/gs)) res.write(chunk({ reasoning_content: part }))
    const args = JSON.stringify({ path: 'main.tex', old_text: wordy, new_text: direct })
    res.write(
      chunk(
        {
          tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: 'edit_file', arguments: args } }],
        },
        'tool_calls',
      ),
    )
  } else {
    res.write(chunk({ content: reply }, 'stop'))
  }
  res.end('data: [DONE]\n\n')
}).listen(Number(process.env.REFRACT_SHOTS_MODEL_PORT || 18191), '127.0.0.1')
