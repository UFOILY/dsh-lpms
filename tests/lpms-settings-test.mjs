import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const base = buildBaseUrl
const { loadConfigSync, DEFAULT_INJECTION_PROMPT, DEFAULT_MEMORY_TASK_PROMPT } = await import(base + 'config.js')
const { createSession } = await import(base + 'session.js')
const { registerUiRoutes } = await import(base + 'ui-routes.js')
const { createLpmsSchedule } = await import(base + 'schedule.js')
const { localTimeZone } = await import(base + 'time.js')
const { countChars } = await import(base + 'text.js')
const { fillTemplate } = await import(base + 'wording.js')

const home = await mkdtemp(join(tmpdir(), 'lpms-settings-'))
await mkdir(join(home, 'Config'), { recursive: true })
await writeFile(join(home, 'Config', 'Init_Data.json'), JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2))
const configFile = join(home, 'Config', 'custom_config.json')
await writeFile(configFile, await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
process.env.LPMS_HOME = home
const loaded = loadConfigSync()
const layers = { async run() { throw new Error('layers not used in settings test') } }

const store = []
const schedule = {
  async list({ sessionId }) { return store.filter((t) => t.sessionId === sessionId).map((t) => t.record) },
  async create(sessionId, request) {
    const record = {
      id: 'sched-' + (store.length + 1), kind: 'daily', title: request.title, prompt: request.prompt,
      time: request.daily.time, timeZone: request.daily.time_zone, scheduledAt: '2026-12-19T01:00:00.000Z'
    }
    store.push({ sessionId, record, status: 'active' })
    return record
  },
  async delete({ sessionId, id }) {
    const i = store.findIndex((t) => t.sessionId === sessionId && t.record.id === id)
    if (i < 0) return { id, deleted: false }
    store.splice(i, 1)
    return { id, deleted: true }
  },
  async catalog() { return store.map((t) => ({ ...t.record, sessionId: t.sessionId, status: t.status })) },
  async update({ sessionId, id, expected, prompt }) {
    const task = store.find((t) => t.sessionId === sessionId && t.record.id === id)
    if (!task) return { id, updated: false, code: 'schedule_not_found' }
    task.record = { ...task.record, prompt }
    return { id, updated: true, record: task.record }
  }
}

const routes = new Map()
registerUiRoutes({ register(route) { routes.set(route.path, route); return () => {} } }, { loaded, layers, schedule })

function fakeReq(method, url, body) {
  const chunks = body === undefined ? [] : [Buffer.from(body, 'utf8')]
  return { method, url, async *[Symbol.asyncIterator]() { for (const chunk of chunks) yield chunk } }
}
function fakeRes() {
  let done
  const finished = new Promise((resolve) => { done = resolve })
  return { status: 0, body: '', writeHead(status) { this.status = status }, end(text) { this.body = text || ''; done() }, finished }
}
async function call(path, method, url, body) {
  const res = fakeRes()
  await routes.get(path).handler(fakeReq(method, url, body), res)
  await res.finished
  return { status: res.status, body: JSON.parse(res.body) }
}
const post = (path, obj) => call(path, 'POST', path, JSON.stringify(obj))

const s1 = await createSession(loaded, 'set-1')
const NOTE = '####s:\n- abc\n'
await writeFile(s1.note, NOTE, 'utf8')
const used = countChars(NOTE)

// —— state 新字段 ——
let r = await call('/lpms/api/state', 'GET', '/lpms/api/state?sessionID=set-1')
assert.equal(r.body.injectionPrompt, DEFAULT_INJECTION_PROMPT)
assert.equal(r.body.memoryTaskPrompt, DEFAULT_MEMORY_TASK_PROMPT)
assert.equal(r.body.scheduleAvailable, true)
assert.deepEqual(r.body.schedules, [])
console.log('  ✓ state 带出 injectionPrompt / memoryTaskPrompt / schedules（空）')

// —— 非 LPMS 任务不被列出 ——
store.push({ sessionId: 'set-1', record: { id: 'foreign-1', kind: 'daily', title: 'My reminder', prompt: 'x', time: '03:00:00', timeZone: 'UTC' }, status: 'active' })
r = await call('/lpms/api/state', 'GET', '/lpms/api/state?sessionID=set-1')
assert.equal(r.body.schedules.length, 0)
console.log('  ✓ 过滤非 LPMS 前缀的 DSH 任务')

// —— maxChars ——
r = await post('/lpms/api/config', { sessionID: 'set-1', maxChars: 'abc' })
assert.equal(r.status, 400); assert.equal(r.body.error, 'invalid_max_chars')
r = await post('/lpms/api/config', { sessionID: 'set-1', maxChars: used + 1 })
assert.equal(r.status, 400); assert.equal(r.body.error, 'max_chars_too_small'); assert.equal(r.body.used, used)
r = await post('/lpms/api/config', { sessionID: 'set-1', maxChars: used + 2 })
assert.equal(r.status, 200); assert.equal(r.body.ok, true); assert.equal(r.body.state.max, used + 2)
assert.equal(loaded.config.maxChars, used + 2, '内存配置立即生效')
let fileJson = JSON.parse(await readFile(configFile, 'utf8'))
assert.equal(fileJson.maxChars, used + 2); assert.ok(fileJson.wording && fileJson.wording.messages, '其它字段保留')
r = await post('/lpms/api/config', { sessionID: 'set-1', maxChars: '' })
assert.equal(r.status, 200); assert.equal(r.body.state.max, 1500, '留空默认 1500')
console.log('  ✓ maxChars：非法/太小拒绝；合法写入并立即生效；留空→1500；其它字段保留')

// —— injectionPrompt ——
r = await post('/lpms/api/config', { sessionID: 'set-1', injectionPrompt: 'no placeholder' })
assert.equal(r.status, 400); assert.equal(r.body.error, 'invalid_injection_prompt')
r = await post('/lpms/api/config', { sessionID: 'set-1', injectionPrompt: '' })
assert.equal(r.status, 400); assert.equal(r.body.error, 'invalid_injection_prompt')
r = await post('/lpms/api/config', { sessionID: 'set-1', injectionPrompt: 'prefix {text} suffix' })
assert.equal(r.status, 200); assert.equal(r.body.state.injectionPrompt, 'prefix {text} suffix')
assert.equal(loaded.config.injectionPrompt, 'prefix {text} suffix')
console.log('  ✓ injectionPrompt：必须含 {text}；保存后立即可用')

// —— 定时任务 ——
r = await post('/lpms/api/schedules', { sessionID: 'set-1', time: '01:00' })
assert.equal(r.status, 200); assert.equal(r.body.schedules.length, 1)
assert.equal(r.body.schedules[0].time, '01:00')
const created = store.find((t) => t.record.title === 'LPMS memory 01:00')
assert.ok(created); assert.equal(created.sessionId, 'set-1')
assert.equal(created.record.prompt, loaded.config.memoryTaskPrompt, '任务提示词取 config')
assert.equal(created.record.time, '01:00:00'); assert.equal(created.record.timeZone, localTimeZone())
r = await post('/lpms/api/schedules', { sessionID: 'set-1', time: '25:00' })
assert.equal(r.status, 400); assert.equal(r.body.error, 'invalid_time')
r = await post('/lpms/api/schedules', { sessionID: 'set-1', time: '1:00' })
assert.equal(r.status, 400); assert.equal(r.body.error, 'invalid_time')
console.log('  ✓ 新增每日任务：时刻校验、title/prompt/timeZone 正确、只列 LPMS 任务')

// —— 任务提示词修改 → 同步已有任务 ——
await createLpmsSchedule(schedule, 'set-2', '02:30', 'old prompt')
const foreignBefore = store.find((t) => t.record.id === 'foreign-1')
r = await post('/lpms/api/config', { sessionID: 'set-1', memoryTaskPrompt: 'UPDATED TASK PROMPT {x}' })
assert.equal(r.status, 200); assert.equal(loaded.config.memoryTaskPrompt, 'UPDATED TASK PROMPT {x}')
const lpmsTasks = store.filter((t) => t.record.title.startsWith('LPMS memory'))
assert.equal(lpmsTasks.length, 2)
for (const task of lpmsTasks) assert.equal(task.record.prompt, 'UPDATED TASK PROMPT {x}', '已有任务同步新提示词')
assert.equal(foreignBefore.record.prompt, 'x', '非 LPMS 任务不受影响')
r = await post('/lpms/api/config', { sessionID: 'set-1', memoryTaskPrompt: '   ' })
assert.equal(r.status, 400); assert.equal(r.body.error, 'invalid_task_prompt')
console.log('  ✓ memoryTaskPrompt：非空校验；修改后所有 LPMS 任务同步，非 LPMS 任务不动')

// —— 删除任务 ——
r = await post('/lpms/api/schedules/delete', { sessionID: 'set-1', id: 'foreign-1' })
assert.equal(r.status, 404); assert.equal(r.body.error, 'schedule_not_found')
r = await post('/lpms/api/schedules/delete', { sessionID: 'set-1', id: created.record.id })
assert.equal(r.status, 200); assert.equal(r.body.schedules.length, 0)
assert.ok(!store.some((t) => t.sessionId === 'set-1' && t.record.id === created.record.id))
console.log('  ✓ 删除：非 LPMS 任务返回 404 不删；LPMS 任务正常删除')

// —— 无 schedule 服务时 ——
const routes2 = new Map()
registerUiRoutes({ register(route) { routes2.set(route.path, route); return () => {} } }, { loaded, layers })
{
  const res = fakeRes()
  await routes2.get('/lpms/api/schedules').handler(fakeReq('POST', '/lpms/api/schedules', JSON.stringify({ sessionID: 'set-1', time: '01:00' })), res)
  await res.finished
  const body = JSON.parse(res.body)
  assert.equal(res.status, 503); assert.equal(body.error, 'schedule_unavailable')
  const res2 = fakeRes()
  await routes2.get('/lpms/api/state').handler(fakeReq('GET', '/lpms/api/state?sessionID=set-1'), res2)
  await res2.finished
  assert.equal(JSON.parse(res2.body).scheduleAvailable, false)
}
console.log('  ✓ 无 schedule 服务：state 标记不可用、创建返回 503')

// —— 入口：注入提示词动态生效（不重启） ——
const webServer = { register(route) { routes2.set(route.path, route); return () => {} } }
let sectionDef = null
const indexMod = await import(base + 'index.js')
indexMod.apply({
  tools: { register() { return () => {} } },
  systemPrompt: { section(def) { sectionDef = def; return () => {} } },
  commands: { register() { return () => {} } },
  logger: { info() {}, warn() {} },
  get(name) { if (name === 'webServer') return webServer; if (name === 'schedule') return schedule; return undefined },
  effect(cb) { cb() }
}, {})
assert.ok(sectionDef, 'system prompt section not registered')
const before = sectionDef.text({ agent: { id: 'set-1' } })
assert.ok(before.includes('prefix {text} suffix') || before.startsWith('prefix '), 'uses saved injection prompt')
assert.ok(before.includes('####s:'))
const res = fakeRes()
await routes2.get('/lpms/api/config').handler(fakeReq('POST', '/lpms/api/config', JSON.stringify({ sessionID: 'set-1', injectionPrompt: 'NEW[{text}]' })), res)
await res.finished
assert.equal(JSON.parse(res.body).ok, true)
const after = sectionDef.text({ agent: { id: 'set-1' } })
assert.equal(after, 'NEW[' + NOTE.trimEnd() + ']')
console.log('  ✓ 注入提示词修改后下一次组装即生效（无需重启）')

await rm(home, { recursive: true, force: true })
console.log('\n设置 / 定时任务 / 注入模板 测试通过')
