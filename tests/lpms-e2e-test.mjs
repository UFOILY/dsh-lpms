import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, stat, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const home = await mkdtemp(join(tmpdir(), 'lpms-e2e-'))
await mkdir(join(home, 'Config'), { recursive: true })
const INIT = JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2) + '\n'
await writeFile(join(home, 'Config', 'Init_Data.json'), INIT)
await writeFile(join(home, 'Config', 'custom_config.json'), await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
process.env.LPMS_HOME = home

const mod = await import(buildBaseUrl + 'index.js')
const tools = new Map(); const commands = new Map()
mod.apply({ tools: { register(d){ tools.set(d.name, d); return () => {} } }, commands: { register(d){ commands.set(d.name, d); return () => {} } }, systemPrompt: { section(){ return () => {} } }, logger: { info(){}, warn(){} } }, {})
await new Promise(r => setTimeout(r, 150))

const has = async (p) => { try { await access(p); return true } catch { return false } }
const agent = (id) => ({ agent: { id } })

// —— 完整正常事务 ——
{
  const A = agent('s-e2e')
  const res = await tools.get('note_submit').execute({ text: '#!!!ignored\n@///增分区\n<---Reason:new section\n$???新分区\n#!!!新分区\n@///增加\n<---Reason:first memory\n$???hello\n' }, A)
  assert.equal(res, 'LPMS：处理完成，事务已结束。')
  const dir = join(home, 'Sessions', 's-e2e')
  assert.equal(await readFile(join(dir, 'Notes', 'Note.txt'), 'utf8'), '####新分区:\n- hello\n')
  assert.equal(await readFile(join(dir, 'Temporary', 'Data.json'), 'utf8'), INIT)
  assert.equal((await stat(join(dir, 'Temporary', 'Note_Preview.txt'))).size, 0)
  assert.equal((await stat(join(dir, 'Temporary', 'Note_WaitingHITL.txt'))).size, 0)
  const hist = (await readdir(join(dir, 'Note_Historical_Changes'))).filter(n => n.endsWith('.txt'))
  assert.equal(hist.length, 1)
  const archived = await readFile(join(dir, 'Note_Historical_Changes', hist[0]), 'utf8')
  assert.match(archived, /增分区/)
  const logLine = JSON.parse((await readFile(join(home, 'Log.txt'), 'utf8')).trim().split('\n').at(-1))
  assert.equal(logLine.event, 'completed'); assert.equal(logLine.via, 'normal'); assert.equal(logLine.session, 's-e2e'); assert.equal(logLine.retry, 0)
  assert.equal(logLine.hash, createHash('sha256').update('', 'utf8').digest('hex'))
  console.log('  ✓ 正常链路：增分区+增加 → Check→Merge→Archive→Record→Reset；Note/归档/日志/重置全对')
}

// —— 覆盖 → HITL → 拒绝新提交 → /lpms-resume ——
{
  const H = agent('h-e2e')
  const first = await tools.get('note_submit').execute({ text: '#!!!ignored\n@///增分区\n$???记忆\n#!!!记忆\n@///增加\n$???old line\n' }, H)
  assert.equal(first, 'LPMS：处理完成，事务已结束。')
  const dir = join(home, 'Sessions', 'h-e2e')
  const noteBefore = await readFile(join(dir, 'Notes', 'Note.txt'), 'utf8')
  const overwrite = await tools.get('note_submit').execute({ text: '#!!!记忆\n@///覆盖\n<---Reason:too much\n$???whole new\n' }, H)
  assert.match(overwrite, /等待人工处理（TSt=100）/)
  assert.match(overwrite, /立即停止/)
  assert.equal(await readFile(join(dir, 'Notes', 'Note.txt'), 'utf8'), noteBefore, '覆盖不得写 Note.txt')
  const data = JSON.parse(await readFile(join(dir, 'Temporary', 'Data.json'), 'utf8'))
  assert.equal(data.TSt, 100); assert.equal(data.hitlReason, 'overwrite')
  const waiting = await readFile(join(dir, 'Temporary', 'Note_WaitingHITL.txt'), 'utf8')
  assert.match(waiting, /等待人工合并的修改/); assert.match(waiting, /覆盖请求/); assert.match(waiting, /#!!!记忆/)
  assert.equal((await readdir(join(dir, 'Note_Historical_Changes', 'HITL'))).length, 1, 'HITL 备份')
  const blocked = await tools.get('note_submit').execute({ text: '#!!!记忆\n@///增加\n$???x' }, H)
  assert.match(blocked, /记忆事务正在进行/)
  assert.match(blocked, /立即停止/)
  const resumed = await commands.get('lpms-resume').handler(H)
  assert.equal(resumed.kind, 'success'); assert.equal(resumed.text, 'LPMS：处理完成，事务已结束。')
  assert.equal(await readFile(join(dir, 'Temporary', 'Data.json'), 'utf8'), INIT)
  assert.equal((await stat(join(dir, 'Temporary', 'Note_WaitingHITL.txt'))).size, 0)
  assert.equal(await readFile(join(dir, 'Notes', 'Note.txt'), 'utf8'), noteBefore, '覆盖被放弃，Note.txt 仍是旧的')
  const logLine = JSON.parse((await readFile(join(home, 'Log.txt'), 'utf8')).trim().split('\n').at(-1))
  assert.equal(logLine.event, 'iresume'); assert.equal(logLine.TSt, 100); assert.equal(logLine.retry, 0)
  console.log('  ✓ 覆盖→TSt=100、WaitingHITL/备份就位、拒新提交；/lpms-resume 放弃并复位')
}

await rm(home, { recursive: true, force: true })
console.log('\n端到端集成测试通过')
