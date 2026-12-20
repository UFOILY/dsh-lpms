import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const base = buildBaseUrl
const { loadConfigSync } = await import(base + 'config.js')
const { createSession } = await import(base + 'session.js')
const { readData, updateData, TST } = await import(base + 'state.js')
const { createDispatcherEnv } = await import(base + 'dispatcher.js')
const { run: recordRun } = await import(base + 'record.js')
const { run: resetRun } = await import(base + 'reset.js')
const { resume } = await import(base + 'resume.js')

const home = await mkdtemp(join(tmpdir(), 'lpms-finish-'))
await mkdir(join(home, 'Config'), { recursive: true })
const INIT = JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2)
await writeFile(join(home, 'Config', 'Init_Data.json'), INIT)
await writeFile(join(home, 'Config', 'custom_config.json'), await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
process.env.LPMS_HOME = home
const loaded = loadConfigSync()
const calls = []
const layers = { async run(layer) { calls.push(layer) } }
const envOf = (id) => createDispatcherEnv(loaded, id, layers)

// 1) Record 正常路径
{
  const s = await createSession(loaded, 'r1')
  await updateData(s, { TSt: TST.ArchiveDone, retry: 2, hash: 'h1' })
  calls.length = 0
  await recordRun(envOf('r1'))
  const log = await readFile(join(home, 'Log.txt'), 'utf8')
  const line = JSON.parse(log.trim().split('\n').at(-1))
  assert.equal(line.session, 'r1'); assert.equal(line.event, 'completed'); assert.equal(line.via, 'normal'); assert.equal(line.retry, 2); assert.equal(line.hash, 'h1')
  assert.equal((await readData(s)).TSt, 5)
  assert.deepEqual(calls, ['reset'])
  console.log('  ✓ Record（正常）：Log 写 JSON 行、TSt=5、派发 reset')
}
// 2) Record HITL 路径
{
  const s = await createSession(loaded, 'r2')
  await updateData(s, { TSt: TST.HITLArchived, hitlReason: 'overwrite' })
  await recordRun(envOf('r2'))
  const log = await readFile(join(home, 'Log.txt'), 'utf8')
  const line = JSON.parse(log.trim().split('\n').at(-1))
  assert.equal(line.via, 'hitl'); assert.equal(line.hitlReason, 'overwrite')
  console.log('  ✓ Record（HITL）：via=hitl、带 hitlReason')
}
// 3) Reset
{
  const s = await createSession(loaded, 'x1')
  await writeFile(s.preview, 'preview-content', 'utf8')
  await writeFile(s.waitingHitl, 'waiting-content', 'utf8')
  await updateData(s, { TSt: TST.RecordDone, hash: 'h', retry: 2, hitlReason: 'overwrite' })
  const archiveFile = join(s.historicalDir, 'keep.txt')
  const backupFile = join(s.hitlBackupDir, 'keep.bak')
  await writeFile(archiveFile, 'A', 'utf8'); await writeFile(backupFile, 'B', 'utf8')
  const logBefore = await readFile(join(home, 'Log.txt'), 'utf8')
  const noteBefore = '####s:\n- untouched\n'
  await writeFile(s.note, noteBefore, 'utf8')
  await resetRun(envOf('x1'))
  assert.equal(await readFile(s.data, 'utf8'), INIT, 'Data.json = Init_Data.json 整文件')
  assert.equal((await stat(s.preview)).size, 0)
  assert.equal((await stat(s.waitingHitl)).size, 0)
  assert.equal(await readFile(s.note, 'utf8'), noteBefore, 'Reset 不动 Note.txt')
  assert.equal(await readFile(archiveFile, 'utf8'), 'A', 'Reset 不删归档')
  assert.equal(await readFile(backupFile, 'utf8'), 'B', 'Reset 不删备份')
  assert.equal(await readFile(join(home, 'Log.txt'), 'utf8'), logBefore, 'Reset 不动 Log')
  console.log('  ✓ Reset：清空 Preview/WaitingHITL、Data 模板恢复；归档/备份/日志/Note 不动')
}
// 4) Resume
{
  const s = await createSession(loaded, 'y1')
  await writeFile(s.preview, 'pending-preview', 'utf8')
  await writeFile(s.waitingHitl, 'pending-waiting', 'utf8')
  await updateData(s, { TSt: TST.MergeDone, retry: 1 })
  await resume(envOf('y1'))
  const log = await readFile(join(home, 'Log.txt'), 'utf8')
  const line = JSON.parse(log.trim().split('\n').at(-1))
  assert.equal(line.event, 'iresume'); assert.equal(line.session, 'y1'); assert.equal(line.TSt, 3); assert.equal(line.retry, 1)
  assert.equal(await readFile(s.data, 'utf8'), INIT)
  assert.equal((await stat(s.preview)).size, 0)
  assert.equal((await stat(s.waitingHitl)).size, 0)
  console.log('  ✓ Resume：记 iresume 事件，直接进 Reset，事务被放弃')
}

// 5) 入口命令：TSt=0 时 /lpms-resume 不动任何东西
{
  const s = await createSession(loaded, 'z1')
  await writeFile(s.preview, 'should-stay', 'utf8')
  const before = await readFile(s.data, 'utf8')
  const logBefore = await readFile(join(home, 'Log.txt'), 'utf8')
  const mod = await import(base + 'index.js')
  const commands = new Map()
  mod.apply({ tools: { register: () => () => {} }, commands: { register: (d) => { commands.set(d.name, d); return () => {} } }, systemPrompt: { section: () => () => {} }, logger: { info() {}, warn() {} } }, {})
  const res = await commands.get('lpms-resume').handler({ agent: { id: 'z1' } })
  assert.equal(res.kind, 'success'); assert.equal(res.text, 'LPMS：处理完成，事务已结束。')
  assert.equal(await readFile(s.data, 'utf8'), before)
  assert.equal(await readFile(s.preview, 'utf8'), 'should-stay')
  assert.equal(await readFile(join(home, 'Log.txt'), 'utf8'), logBefore)
  console.log('  ✓ /lpms-resume 在 TSt=0 时返回 Done 且不改动任何文件')
}

await rm(home, { recursive: true, force: true })
console.log('\nRecord / Reset / Resume 测试通过')
