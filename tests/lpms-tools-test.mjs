import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const home = await mkdtemp(join(tmpdir(), 'lpms-tools-'))
await mkdir(join(home, 'Config'), { recursive: true })
await writeFile(join(home, 'Config', 'Init_Data.json'), JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2))
await writeFile(join(home, 'Config', 'custom_config.json'), await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
process.env.LPMS_HOME = home
const mod = await import(buildBaseUrl + 'index.js')
const tools = {}
mod.apply({
  tools: { register(def) { tools[def.name] = def; return () => {} } },
  systemPrompt: { section() { return () => {} } },
  commands: { register() { return () => {} } },
  logger: { info() {}, warn() {} },
  effect(cb) { cb() }
}, {})
assert.ok(tools.note_submit.description.includes('用 note_submit 提交核心记忆'))
assert.ok(tools.note_submit.description.includes('增分区'))
assert.ok(tools.note_submit.parameters.properties.text.description.includes('LPMS DSL 请求文本'))
await new Promise((r) => setTimeout(r, 300))
await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
console.log('note_submit tool description test OK')
