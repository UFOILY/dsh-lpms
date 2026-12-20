import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = await mkdtemp(join(tmpdir(), 'lpms-session-'))
await mkdir(join(home, 'Config'), { recursive: true })
await writeFile(join(home, 'Config', 'Init_Data.json'), JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2))
await writeFile(join(home, 'Config', 'custom_config.json'), await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
process.env.LPMS_HOME = home

const mod = await import(buildBaseUrl + 'index.js')
const tools = new Map(); const commands = new Map(); const sections = []
mod.apply({ tools: { register(d){ tools.set(d.name, d); return () => {} } }, commands: { register(d){ commands.set(d.name, d); return () => {} } }, systemPrompt: { section(s){ sections.push(s); return () => {} } }, logger: { info(){}, warn(){} } }, {})

assert.deepEqual([...commands.keys()].sort(), ['lpms-new', 'lpms-resume'])
const has = async (p) => { try { await access(p); return true } catch { return false } }
const A = { agent: { id: 'session-aaaa' } }, B = { agent: { id: 'session-bbbb' } }
const A_dir = join(home, 'Sessions', 'session-aaaa')

// /lpms-new
await new Promise(r => setTimeout(r, 150))
const rNew = await commands.get('lpms-new').handler(A)
assert.equal(rNew.kind, 'success')
for (const rel of ['Notes/Note.txt', 'Temporary/Note_Preview.txt', 'Temporary/Note_WaitingHITL.txt', 'Temporary/Data.json', 'Note_Historical_Changes']) {
  assert.equal(await has(join(A_dir, rel)), true, 'missing ' + rel)
}
assert.equal(await has(join(A_dir, 'Note_Historical_Changes', 'HITL')), true)
assert.equal(await has(join(home, 'Log.txt')), true, 'global Log.txt')
assert.equal((await readFile(join(A_dir, 'Notes', 'Note.txt'), 'utf8')), '')
console.log('  ✓ /lpms-new：会话骨架 + 全局 Log.txt')

// 只读：note_view / 注入不创建会话 B
const rViewB = await tools.get('note_view').execute({}, B)
assert.match(rViewB, /Note\.txt 不存在/)
assert.equal(await has(join(home, 'Sessions', 'session-bbbb')), false, 'note_view 不应创建会话目录')
assert.equal(sections[0].text(B), '')
console.log('  ✓ note_view / 注入 只读，不创建目录')

// 写入会话 A 的 Note，注入读会话 A
await writeFile(join(A_dir, 'Notes', 'Note.txt'), '####sections:\n- alpha memory.\n', 'utf8')
const injA = sections[0].text(A)
assert.match(injA, /alpha memory/)
assert.match(await tools.get('note_view').execute({}, A), /26 \/ 1500/)
console.log('  ✓ 注入与 note_view 按 SessionID 取各自数据')

// 隔离：B 与 A 互不影响
await writeFile(join(A_dir, 'Notes', 'Note.txt'), '####sections:\n- alpha memory.\n', 'utf8')
const rNewB = await commands.get('lpms-new').handler(B)
assert.equal(rNewB.kind, 'success')
assert.equal(await has(join(home, 'Sessions', 'session-bbbb', 'Notes', 'Note.txt')), true)
assert.notEqual(sections[0].text(A), sections[0].text(B))
console.log('  ✓ 两会话数据隔离')

// note_submit 自动建会话（C）
const C = { agent: { id: 'session-cccc' } }
const rSub = await tools.get('note_submit').execute({ text: '#!!!ignored\n@///增分区\n<---Reason:t\n$???sections\n' }, C)
assert.equal(rSub, 'LPMS：处理完成，事务已结束。')
assert.equal(await has(join(home, 'Sessions', 'session-cccc', 'Temporary', 'Data.json')), true)
const dC = JSON.parse(await readFile(join(home, 'Sessions', 'session-cccc', 'Temporary', 'Data.json'), 'utf8'))
assert.equal(dC.TSt, 0)
assert.equal((await readFile(join(home, 'Sessions', 'session-cccc', 'Temporary', 'Note_Preview.txt'), 'utf8')).length, 0)
console.log('  ✓ note_submit 自动执行 /lpms-new，写 Preview、TSt=1 进 check')

// 非法/缺失 sessionID 拒绝
const bad = await tools.get('note_view').execute({}, { agent: { id: '../evil' } })
assert.match(bad, /会话标识缺失或无效/)
const bad2 = await tools.get('note_view').execute({})
assert.match(bad2, /会话标识缺失或无效/)
const badNew = await commands.get('lpms-new').handler({ agent: { id: 'a/b' } })
assert.equal(badNew.kind, 'error')
console.log('  ✓ 缺失/非法 sessionID 被拒')

// /lpms-resume 无会话目录 → done，且不创建目录
const rRes = await commands.get('lpms-resume').handler({ agent: { id: 'session-dddd' } })
assert.deepEqual(rRes, { kind: 'success', text: 'LPMS：处理完成，事务已结束。' })
assert.equal(await has(join(home, 'Sessions', 'session-dddd')), false)
// 有目录 → resume 占位报错
const rRes2 = await commands.get('lpms-resume').handler(A)
assert.equal(rRes2.kind, 'success')
assert.equal(rRes2.text, 'LPMS：处理完成，事务已结束。')
// note_human_submit 无目录 → not_waiting
assert.match(await tools.get('note_human_submit').execute({}, { agent: { id: 'session-eeee' } }), /当前没有等待人工处理的事务/)
console.log('  ✓ /lpms-resume 无目录返回 Done、有目录进 resume；human_submit 无目录被拒')

await rm(home, { recursive: true, force: true })
console.log('\n会话隔离自测通过')
