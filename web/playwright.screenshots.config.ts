import { defineConfig } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { account } from './screenshots/paper.ts'

// The README screenshots (`make screenshots`): the built binary with sign-in, one account and a
// scripted model (screenshots/fake-model.mjs). Not part of `make e2e`. The PNGs land in
// test-results/screenshots/ (emptied on each run); the Makefile converts them into ../assets/screenshots/.
const port = Number(process.env.REFRACT_SHOTS_PORT || 18190)
const modelPort = Number(process.env.REFRACT_SHOTS_MODEL_PORT || 18191)
// Workers load this config too: they inherit the runner's folder, key and password through the
// environment, and the runner, which made them, removes the folder when it exits.
const ownDataDir = !process.env.REFRACT_SHOTS_DATA_DIR
const dataDir = (process.env.REFRACT_SHOTS_DATA_DIR ??= mkdtempSync(join(tmpdir(), 'refract-shots-')))
const key = (process.env.REFRACT_SHOTS_KEY ??= randomBytes(32).toString('base64'))
if (ownDataDir) {
  process.on('exit', () => rmSync(dataDir, { recursive: true, force: true }))
  // `refract users add` prints the new account's password on its own indented line.
  const out = execFileSync('../refract', ['users', 'add', account], {
    env: { ...process.env, REFRACT_DATA_DIR: dataDir, REFRACT_SECRET_KEY: key },
  }).toString()
  const password = out.match(/^ {2}(\S+)$/m)?.[1]
  if (!password) throw new Error('refract users add printed no password')
  process.env.REFRACT_SHOTS_PASSWORD = password
}

export default defineConfig({
  testDir: 'screenshots',
  outputDir: 'test-results/screenshots',
  timeout: 300_000,
  expect: { timeout: 20_000 },
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    channel: 'chrome',
    viewport: { width: 1600, height: 1000 },
    deviceScaleFactor: 2,
    locale: 'en-US',
    actionTimeout: 20_000,
    timezoneId: 'Europe/Madrid',
  },
  webServer: [
    {
      command: 'node screenshots/fake-model.mjs',
      url: `http://127.0.0.1:${modelPort}/v1/models`,
      env: { REFRACT_SHOTS_MODEL_PORT: String(modelPort) },
    },
    {
      command: '../refract',
      url: `http://127.0.0.1:${port}/healthz`,
      env: {
        REFRACT_AUTH: 'builtin',
        REFRACT_ADDR: `127.0.0.1:${port}`,
        REFRACT_DATA_DIR: dataDir,
        REFRACT_SECRET_KEY: key,
      },
    },
  ],
})
