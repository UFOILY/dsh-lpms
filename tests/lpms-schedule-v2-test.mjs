import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
const base = buildBaseUrl
const { createLpmsSchedule, listLpmsSchedules, deleteLpmsSchedule, syncLpmsSchedulePrompts, isHostTaskScheduleService } = await import(base + 'schedule.js')

// —— 模拟新版 DSH（0.2.2-rc.5+ / 0.3.x）的 Host-task schedule 服务 ——
const store = new Map()
function makeEntry(id, request, target) {
  return { id, kind: 'daily', title: request.title, prompt: request.prompt, time: request.timing.daily.time, timeZone: request.timing.daily.time_zone, scheduledAt: '2026-12-21T01:00:00.000Z', updatedAt: 'v1' }
}
const service = {
  async catalog() {
    return [...store.values()].map((t) => ({ ...t.entry, target: t.target, involvedSessionIds: [t.target.sessionId], status: t.status }))
  },
  async create(request) {
    if (!request.timing || typeof request.timing !== 'object' || !('kind' in request.timing)) throw new Error('timing must contain exactly kind and its matching selector.')
    if (request.timing.kind !== 'daily' || !request.timing.daily) throw new Error('timing must contain exactly kind and its matching selector.')
    if (!request.target || request.target.kind !== 'session' || typeof request.target.sessionId !== 'string') throw new Error('target is required')
    const id = 'sched-' + (store.size + 1)
    const entry = makeEntry(id, request, request.target)
    store.set(id, { entry, target: request.target, status: 'active' })
    return { ...entry, target: request.target, status: 'active' }
  },
  async edit(request) {
    if (request.action === 'delete') {
      if (!store.has(request.id)) return { id: request.id, code: 'schedule_not_found' }
      store.delete(request.id)
      return { id: request.id, deleted: true }
    }
    if (request.action === 'update') {
      const t = store.get(request.id)
      if (!t) return { id: request.id, code: 'schedule_not_found' }
      if (request.patch && typeof request.patch.prompt === 'string') t.entry = { ...t.entry, prompt: request.patch.prompt, updatedAt: 'v2' }
      return { ...t.entry, target: t.target, status: t.status }
    }
    throw new Error('bad edit request')
  }
}
assert.equal(isHostTaskScheduleService(service), true)

// 别的会话、别的标题的任务
store.set('other', { entry: { id: 'other', kind: 'daily', title: 'LPMS memory 09:00', prompt: 'foreign', time: '09:00:00', timeZone: 'UTC', updatedAt: 'v1' }, target: { kind: 'session', sessionId: 'sess-b' }, status: 'active' })
store.set('foreign', { entry: { id: 'foreign', kind: 'daily', title: 'My reminder', prompt: 'x', time: '10:00:00', timeZone: 'UTC', updatedAt: 'v1' }, target: { kind: 'session', sessionId: 'sess-a' }, status: 'active' })

// 新建：使用 timing + target
await createLpmsSchedule(service, 'sess-a', '01:00', 'prompt A')
let list = await listLpmsSchedules(service, 'sess-a')
assert.equal(list.length, 1); assert.equal(list[0].time, '01:00')
let entryA = [...store.values()].find((t) => t.target.sessionId === 'sess-a' && t.entry.title === 'LPMS memory 01:00')
assert.ok(entryA, 'created with target session')
assert.equal(entryA.entry.prompt, 'prompt A')
console.log('  ✓ 新版 API：create 用 timing+target，list 按 target 会话和 LPMS 前缀过滤')

await createLpmsSchedule(service, 'sess-b', '02:30', 'prompt B')
assert.equal((await listLpmsSchedules(service, 'sess-a')).length, 1)
assert.equal((await listLpmsSchedules(service, 'sess-b')).length, 2) // own task + other session-bound LPMS task

// 更新提示词：edit 同步所有活跃 LPMS 任务
await syncLpmsSchedulePrompts(service, 'NEW PROMPT')
for (const t of store.values()) {
  if (t.entry.title.startsWith('LPMS memory')) assert.equal(t.entry.prompt, 'NEW PROMPT')
}
assert.equal(store.get('foreign').entry.prompt, 'x')
console.log('  ✓ 新版 API：edit(patch.prompt) 同步所有 LPMS 任务，非 LPMS 任务不动')

// 删除：要么按会话归属校验，要么走 edit(action=delete)
assert.equal(await deleteLpmsSchedule(service, 'sess-a', store.get('other').entry.id), false)
assert.equal(await deleteLpmsSchedule(service, 'sess-a', entryA.entry.id), true)
assert.equal((await listLpmsSchedules(service, 'sess-a')).length, 0)
assert.equal(await deleteLpmsSchedule(service, 'sess-a', 'sched-999'), false)
console.log('  ✓ 新版 API：删除校验会话归属并调用 edit(action=delete)')

console.log('\n定时任务新版 API 适配测试通过')
