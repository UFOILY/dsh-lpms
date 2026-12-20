import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const base = buildBaseUrl
const { loadConfigSync } = await import(base + 'config.js')
const { createSession } = await import(base + 'session.js')
const { updateData, TST } = await import(base + 'state.js')
const { registerUiRoutes } = await import(base + 'ui-routes.js')
const hitlCheck = await import(base + 'hitl_check.js')
const hitlArchive = await import(base + 'hitl_archive.js')
const record = await import(base + 'record.js')
const reset = await import(base + 'reset.js')
const { dispatch } = await import(base + 'dispatcher.js')

const home = await mkdtemp(join(tmpdir(), 'lpms-ui-'))
await mkdir(join(home, 'Config'), { recursive: true })
await writeFile(join(home, 'Config', 'Init_Data.json'), JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2))
await writeFile(join(home, 'Config', 'custom_config.json'), await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
process.env.LPMS_HOME = home
const loaded = loadConfigSync()
const layers = { async run(layer, env) {
  switch (layer) {
    case 'hitl_check': return hitlCheck.run(env)
    case 'hitl_archive': return hitlArchive.run(env)
    case 'record': return record.run(env)
    case 'reset': return reset.run(env)
    default: throw new Error('unexpected layer ' + layer)
  }
} }

const routes = new Map()
registerUiRoutes({ register(route) { routes.set(route.path, route); return () => {} } }, { loaded, layers })
assert.deepEqual([...routes.keys()].sort(), ['/lpms/api/config', '/lpms/api/schedules', '/lpms/api/schedules/delete', '/lpms/api/state', '/lpms/api/submit'])

function fakeReq(method, url, body) {
  const chunks = body === undefined ? [] : [Buffer.from(body, 'utf8')]
  return { method, url, async *[Symbol.asyncIterator]() { for (const chunk of chunks) yield chunk } }
}
function fakeRes() {
  let done
  const finished = new Promise((resolve) => { done = resolve })
  return {
    status: 0, body: '',
    writeHead(status) { this.status = status },
    end(text) { this.body = text || ''; done() },
    finished
  }
}
async function call(path, method, url, body) {
  const res = fakeRes()
  await routes.get(path).handler(fakeReq(method, url, body), res)
  await res.finished
  return { status: res.status, body: JSON.parse(res.body) }
}

// 会话处于 TSt=100：可编辑、带 WaitingHITL
const s = await createSession(loaded, 'ui-1')
await writeFile(s.note, '####s:\n- old\n', 'utf8')
await writeFile(s.preview, '#!!!s\n@///覆盖\n$???whole\n', 'utf8')
await writeFile(s.waitingHitl, '# header\n\n#!!!s\n@///覆盖\n$???whole\n', 'utf8')
await updateData(s, { TSt: TST.WaitingHITL, hitlReason: 'overwrite' })

let r = await call('/lpms/api/state', 'GET', '/lpms/api/state?sessionID=ui-1')
assert.equal(r.status, 200); assert.equal(r.body.ok, true)
assert.equal(r.body.TSt, 100); assert.equal(r.body.editable, true)
assert.match(r.body.note, /old/); assert.match(r.body.waitingHitl, /header/)
assert.equal(r.body.max, 1500); assert.ok(r.body.used > 0)
console.log('  ✓ GET /lpms/api/state：返回 TSt/Note/WaitingHITL/字数/editable')

// 非法 sessionID、未知会话
let bad = await call('/lpms/api/state', 'GET', '/lpms/api/state?sessionID=../x')
assert.equal(bad.status, 400); assert.equal(bad.body.error, 'invalid_session')
let none = await call('/lpms/api/state', 'GET', '/lpms/api/state?sessionID=no-such')
assert.equal(none.status, 200); assert.equal(none.body.exists, false); assert.equal(none.body.editable, false)
console.log('  ✓ 非法 sessionID 400；不存在的会话返回 exists=false')

// 非 100 状态提交被拒
await updateData(s, { TSt: TST.Idle })
r = await call('/lpms/api/submit', 'POST', '/lpms/api/submit', JSON.stringify({ sessionID: 'ui-1', note: '####s:\n- x\n' }))
assert.equal(r.status, 409); assert.equal(r.body.error, 'not_waiting_for_hitl')
console.log('  ✓ 非 TSt=100 的提交 → 409 not_waiting_for_hitl')

// 回到 100，提交合法 Note → 全链路走完
await updateData(s, { TSt: TST.WaitingHITL, hitlReason: 'overwrite' })
await writeFile(s.waitingHitl, '# header\n\n#!!!s\n@///覆盖\n$???whole\n', 'utf8')
r = await call('/lpms/api/submit', 'POST', '/lpms/api/submit', JSON.stringify({ sessionID: 'ui-1', note: '####s:\n- human edit\n' }))
assert.equal(r.status, 200); assert.equal(r.body.ok, true)
assert.equal(r.body.state.TSt, 0); assert.equal(r.body.state.editable, false)
assert.equal(await readFile(s.note, 'utf8'), '####s:\n- human edit\n')
console.log('  ✓ POST /lpms/api/submit（合法）：写入 Note、note_human_submit 跑完整链、返回 TSt=0')

// 再进 100，提交非法格式 → 报错、恢复备份、仍为 100
await updateData(s, { TSt: TST.WaitingHITL, hitlReason: 'retry_limit' })
await dispatch({ invocation: 'Mission', sessionID: 'ui-1' }, { loaded, layers })
const before = await readFile(s.note, 'utf8')
r = await call('/lpms/api/submit', 'POST', '/lpms/api/submit', JSON.stringify({ sessionID: 'ui-1', note: '- orphan\n' }))
assert.equal(r.status, 200); assert.equal(r.body.ok, false)
assert.match(r.body.error, /未通过 HITL Check 层校验/)
assert.equal(r.body.state.TSt, 100); assert.equal(r.body.state.editable, true)
assert.equal(await readFile(s.note, 'utf8'), before)
console.log('  ✓ POST /lpms/api/submit（非法）：返回错误文案、备份恢复、仍 TSt=100')

await rm(home, { recursive: true, force: true })
console.log('\nUI 路由测试通过')
