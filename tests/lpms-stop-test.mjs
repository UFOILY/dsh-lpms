import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, access, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = await mkdtemp(join(tmpdir(), 'lpms-stop-'))
await mkdir(join(home, 'Config'), { recursive: true })
await writeFile(join(home, 'Config', 'Init_Data.json'), JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2))
await writeFile(join(home, 'Config', 'custom_config.json'), await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
process.env.LPMS_HOME = home

const mod = await import(buildBaseUrl + 'index.js')
const tools = {}
let sectionDef = null
mod.apply({
  tools: { register(def) { tools[def.name] = def; return () => {} } },
  systemPrompt: { section(def) { sectionDef = def; return () => {} } },
  commands: { register() { return () => {} } },
  logger: { info() {}, warn() {} },
  effect(cb) { cb() }
}, {})
await new Promise((r) => setTimeout(r, 150))
const agent = (id) => ({ agent: { id } })
const dataPath = (id) => join(home, 'Sessions', id, 'Temporary', 'Data.json')
const readData = async (id) => JSON.parse(await readFile(dataPath(id), 'utf8'))
const hasFile = async (p) => { try { await access(p); return true } catch { return false } }

// 工具描述 & 注入提示词包含停止规则
const desc = tools.note_submit.description
assert.ok(desc.includes('错误处理'), 'note_submit description has error handling')
assert.ok(desc.includes('立即停止'), 'note_submit description has stop rule')
assert.ok(desc.includes('TSt=100'))
const injected = sectionDef.text(agent('stop-2')) // may be '' before session exists
assert.ok(typeof injected === 'string')

// —— 普通对话：错误格式连续 3 次 →
const A = agent('stop-1')
const bad = '#!!!不存在的分区\n@///增加\n$???x\n'
let r = await tools.note_submit.execute({ text: bad }, A)
assert.match(r, /修改未通过 Check 层校验（失败次数 1\/3）/)
assert.match(r, /分区「不存在的分区」不存在/)
assert.ok(!r.includes('立即停止'), 'intermediate rejection must not tell model to stop')
assert.equal((await readData('stop-1')).TSt, 0)
console.log('  ✓ 第 1 次校验失败：retry 1/3、TSt=0、不要求停止')

r = await tools.note_submit.execute({ text: bad }, A)
assert.match(r, /失败次数 2\/3/); assert.equal((await readData('stop-1')).TSt, 0)

r = await tools.note_submit.execute({ text: bad }, A)
assert.match(r, /失败次数 3\/3/); assert.match(r, /已达到重试上限/); assert.match(r, /TSt=100/); assert.match(r, /立即停止/); assert.match(r, /反馈给用户/); assert.match(r, /结束本轮回复/)
let d = await readData('stop-1')
assert.equal(d.TSt, 100); assert.equal(d.retry, 3); assert.equal(d.hitlReason, 'retry_limit')
const waiting = await readFile(join(home, 'Sessions', 'stop-1', 'Temporary', 'Note_WaitingHITL.txt'), 'utf8')
assert.match(waiting, /等待人工合并的修改/); assert.match(waiting, /重试超限/)
console.log('  ✓ 第 3 次失败 → TSt=100：报错含重试上限 + 命令停止/反馈用户/结束本轮；WaitingHITL 中文头部')

r = await tools.note_submit.execute({ text: '#!!!s\n@///增加\n$???y\n' }, A)
assert.match(r, /记忆事务正在进行/); assert.match(r, /TSt=100/); assert.match(r, /立即停止/); assert.match(r, /结束本轮回复/)
assert.equal((await readData('stop-1')).TSt, 100)
console.log('  ✓ TSt=100 时再次 note_submit：拒绝 + 命令停止')

// —— 覆盖 → 进入 HITL → waiting_hitl 也命令停止 ——
const B = agent('stop-2')
r = await tools.note_submit.execute({ text: '#!!!ignored\n@///增分区\n$???s\n' }, B)
assert.match(r, /LPMS：处理完成/)
r = await tools.note_submit.execute({ text: '#!!!s\n@///覆盖\n<---Reason:x\n$???whole new\n' }, B)
assert.match(r, /等待人工处理（TSt=100）/); assert.match(r, /立即停止/); assert.match(r, /反馈给用户/)
d = await readData('stop-2'); assert.equal(d.TSt, 100); assert.equal(d.hitlReason, 'overwrite')
assert.equal(await readFile(join(home, 'Sessions', 'stop-2', 'Notes', 'Note.txt'), 'utf8'), '####s:\n')
console.log('  ✓ 覆盖 → TSt=100：waiting_hitl 文案命令停止并反馈用户')

// —— 注入提示词里的停止条款在 Note 存在后可见 ——
const injected2 = sectionDef.text(B)
assert.match(injected2, /如果工具返回错误或要求等待人工处理（TSt=100）/)
console.log('  ✓ injectionPrompt 含停止条款')

await new Promise((r) => setTimeout(r, 300))
await rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
console.log('\n错误停止协议测试通过')
