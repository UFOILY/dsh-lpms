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
const { run: archiveRun } = await import(base + 'archive.js')
const { run: hitlArchiveRun } = await import(base + 'hitl_archive.js')
const { localDate } = await import(base + 'time.js')

const home = await mkdtemp(join(tmpdir(), 'lpms-archive-'))
await mkdir(join(home, 'Config'), { recursive: true })
await writeFile(join(home, 'Config', 'Init_Data.json'), JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2))
await writeFile(join(home, 'Config', 'custom_config.json'), await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
process.env.LPMS_HOME = home
const loaded = loadConfigSync()
const calls = []
const layers = { async run(layer) { calls.push(layer) } }
const today = localDate()

// 正常 Archive
{
  const session = await createSession(loaded, 'a1')
  const env = createDispatcherEnv(loaded, 'a1', layers)
  const PREVIEW = '#!!!s\n@///增加\n<---Reason:x\n$???new memory\n'
  await writeFile(session.preview, PREVIEW, 'utf8')
  await updateData(session, { TSt: TST.MergeDone })
  calls.length = 0
  await archiveRun(env)
  const files = (await readdir(session.historicalDir)).filter((n) => n.endsWith('.txt'))
  assert.deepEqual(files, [`${today}.txt`])
  assert.equal(await readFile(join(session.historicalDir, `${today}.txt`), 'utf8'), PREVIEW)
  assert.equal((await readData(session)).TSt, 4)
  assert.deepEqual(calls, ['record'])
  console.log('  ✓ Archive：Note_Preview 原文 → YYYY-MM-DD.txt；TSt=4；派发 record')
  // 同日第二次
  await updateData(session, { TSt: TST.MergeDone })
  await archiveRun(env)
  const files2 = (await readdir(session.historicalDir)).filter((n) => n.endsWith('.txt')).sort()
  assert.deepEqual(files2, [`${today}-1.txt`, `${today}.txt`])
  assert.equal(await readFile(join(session.historicalDir, `${today}-1.txt`), 'utf8'), PREVIEW)
  console.log('  ✓ 同日冲突：使用 YYYY-MM-DD-1.txt，不覆盖已有归档')
}

// HITL Archive
{
  const session = await createSession(loaded, 'a2')
  const env = createDispatcherEnv(loaded, 'a2', layers)
  const WAITING = '# LPMS: modification awaiting manual merge\n# time: t\n# reason: overwrite request\n\n#!!!s\n@///覆盖\n$???whole'
  await writeFile(session.waitingHitl, WAITING, 'utf8')
  await updateData(session, { TSt: TST.HITLValidated })
  calls.length = 0
  await hitlArchiveRun(env)
  const files = (await readdir(session.historicalDir)).filter((n) => n.endsWith('.txt'))
  assert.deepEqual(files, [`${today}.txt`])
  assert.equal(await readFile(join(session.historicalDir, `${today}.txt`), 'utf8'), WAITING)
  assert.equal((await stat(session.waitingHitl)).size, 0, 'WaitingHITL 清空为 0 字节')
  assert.equal((await readData(session)).TSt, 102)
  assert.deepEqual(calls, ['record'])
  console.log('  ✓ HITL Archive：WaitingHITL 原文归档、原文件清空为 0 字节、TSt=102')
}

await rm(home, { recursive: true, force: true })
console.log('\nArchive / HITL Archive 测试通过')
