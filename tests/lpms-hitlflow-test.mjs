import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, stat, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const home = await mkdtemp(join(tmpdir(), 'lpms-hitlflow-'))
await mkdir(join(home, 'Config'), { recursive: true })
const INIT = JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2) + '\n'
await writeFile(join(home, 'Config', 'Init_Data.json'), INIT)
await writeFile(join(home, 'Config', 'custom_config.json'), await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
process.env.LPMS_HOME = home
const mod = await import(buildBaseUrl + 'index.js')
const tools = new Map(); const commands = new Map()
mod.apply({ tools: { register(d){ tools.set(d.name, d); return () => {} } }, commands: { register(d){ commands.set(d.name, d); return () => {} } }, systemPrompt: { section(){ return () => {} } }, logger: { info(){}, warn(){} } }, {})
await new Promise(r => setTimeout(r, 150))
const agent = (id) => ({ agent: { id } })

const H = agent('h2')
assert.equal(await tools.get('note_submit').execute({ text: '#!!!ignored\n@///增分区\n$???记忆\n#!!!记忆\n@///增加\n$???old line\n' }, H), 'LPMS：处理完成，事务已结束。')
const dir = join(home, 'Sessions', 'h2')
const notePath = join(dir, 'Notes', 'Note.txt')
const before = await readFile(notePath, 'utf8')

assert.match(await tools.get('note_submit').execute({ text: '#!!!记忆\n@///覆盖\n<---Reason:x\n$???whole new\n' }, H), /等待人工处理（TSt=100）/)
const data1 = JSON.parse(await readFile(join(dir, 'Temporary', 'Data.json'), 'utf8'))
assert.equal(data1.TSt, 100)

// 人类手写了一个非法格式的 Note.txt，然后 note_human_submit
await writeFile(notePath, '- orphan line\n', 'utf8')
const bad = await tools.get('note_human_submit').execute({}, H)
assert.match(bad, /未通过 HITL Check 层校验/)
assert.match(bad, /已从 HITL 备份恢复/)
assert.equal(await readFile(notePath, 'utf8'), before, '非法修改被备份恢复')
assert.equal(JSON.parse(await readFile(join(dir, 'Temporary', 'Data.json'), 'utf8')).TSt, 100)
console.log('  ✓ HITL 提交非法 → 备份恢复、TSt=100、报错')

// 人类改回合法内容
const humanNote = '####记忆:\n- old line\n- human added\n'
await writeFile(notePath, humanNote, 'utf8')
const ok = await tools.get('note_human_submit').execute({}, H)
assert.equal(ok, 'LPMS：处理完成，事务已结束。')
assert.equal(await readFile(notePath, 'utf8'), humanNote)
assert.equal(JSON.parse(await readFile(join(dir, 'Temporary', 'Data.json'), 'utf8')).TSt, 0)
assert.equal((await stat(join(dir, 'Temporary', 'Note_WaitingHITL.txt'))).size, 0)
assert.equal((await stat(join(dir, 'Temporary', 'Note_Preview.txt'))).size, 0)
const hist = (await readdir(join(dir, 'Note_Historical_Changes'))).filter(n => n.endsWith('.txt')).sort()
assert.equal(hist.length, 2)
const contents = await Promise.all(hist.map((n) => readFile(join(dir, 'Note_Historical_Changes', n), 'utf8')))
assert.ok(contents.some((t) => t.includes('等待人工合并的修改')))
const logLine = JSON.parse((await readFile(join(home, 'Log.txt'), 'utf8')).trim().split('\n').at(-1))
assert.equal(logLine.via, 'hitl'); assert.equal(logLine.hitlReason, 'overwrite'); assert.equal(logLine.session, 'h2')
console.log('  ✓ 人类提交合法 → HITL Check→HITL Archive→Record(102)→Reset；WaitingHITL 归档清空、TSt=0、日志 via=hitl')

await rm(home, { recursive: true, force: true })
console.log('\nHITL 全链路测试通过')
