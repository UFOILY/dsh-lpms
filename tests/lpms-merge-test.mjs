import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const base = buildBaseUrl
const { loadConfigSync } = await import(base + 'config.js')
const { createSession } = await import(base + 'session.js')
const { readData, updateData, TST } = await import(base + 'state.js')
const { createDispatcherEnv } = await import(base + 'dispatcher.js')
const { run: mergeRun } = await import(base + 'merge.js')

const home = await mkdtemp(join(tmpdir(), 'lpms-merge-'))
await mkdir(join(home, 'Config'), { recursive: true })
await writeFile(join(home, 'Config', 'Init_Data.json'), JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2))
await writeFile(join(home, 'Config', 'custom_config.json'), await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
process.env.LPMS_HOME = home
const loaded = loadConfigSync()
const calls = []
const layers = { async run(layer) { calls.push(layer) } }
const h = (s) => createHash('sha256').update(s, 'utf8').digest('hex')
async function mk(id, note, preview) {
  const session = await createSession(loaded, id)
  await writeFile(session.note, note, 'utf8')
  await writeFile(session.preview, preview, 'utf8')
  await updateData(session, { TSt: TST.CheckDone, hash: h(note), retry: 0 })
  return { session, env: createDispatcherEnv(loaded, id, layers) }
}
const NOTE = '####s:\n- a\n'

// 1) 增加
{
  const { session, env } = await mk('m1', NOTE, '#!!!s\n@///增加\n$???b')
  await mergeRun(env)
  assert.equal(await readFile(session.note, 'utf8'), '####s:\n- a\n- b\n')
  assert.equal((await readData(session)).TSt, 3)
  console.log('  ✓ 增加：写入 Note.txt、TSt=3')
}
// 2) 增分区 + 同一份里往新分区增加
{
  const { session, env } = await mk('m2', NOTE, '#!!!ignored\n@///增分区\n$???新分区\n#!!!新分区\n@///增加\n$???hello')
  await mergeRun(env)
  assert.equal(await readFile(session.note, 'utf8'), '####s:\n- a\n\n####新分区:\n- hello\n')
  assert.equal((await readData(session)).TSt, 3)
  console.log('  ✓ 增分区 + 增加：新分区追加到末尾')
}
// 3) 重写
{
  const { session, env } = await mk('m3', NOTE, '#!!!s\n@///重写\n&\\\\\\a\n$???A!')
  await mergeRun(env)
  assert.equal(await readFile(session.note, 'utf8'), '####s:\n- A!\n')
  assert.equal((await readData(session)).TSt, 3)
  console.log('  ✓ 重写：替换匹配行')
}
// 4) 哈希不一致
{
  const { session, env } = await mk('m4', NOTE, '#!!!s\n@///增加\n$???b')
  await updateData(session, { hash: h('something else') })
  await mergeRun(env)
  let d = await readData(session)
  assert.equal(d.TSt, 100); assert.equal(d.hitlReason, 'hash_mismatch')
  assert.equal(await readFile(session.note, 'utf8'), NOTE)
  const waiting = await readFile(session.waitingHitl, 'utf8')
  assert.match(waiting, /哈希不一致/)
  assert.equal((await readdir(session.hitlBackupDir)).length, 1)
  console.log('  ✓ 哈希不一致：Note 未改、TSt=100、hitlReason=hash_mismatch、WaitingHITL/备份已建')
}
// 5) 覆盖
{
  const { session, env } = await mk('m5', NOTE, '#!!!s\n@///覆盖\n$???whole')
  await mergeRun(env)
  const d = await readData(session)
  assert.equal(d.TSt, 100); assert.equal(d.hitlReason, 'overwrite')
  assert.equal(await readFile(session.note, 'utf8'), NOTE)
  assert.match(await readFile(session.waitingHitl, 'utf8'), /覆盖请求/)
  console.log('  ✓ 覆盖：Note 未改、TSt=100、hitlReason=overwrite')
}
// 6) 没有 hash（Check 未写）也按哈希不一致处理
{
  const { session, env } = await mk('m6', NOTE, '#!!!s\n@///增加\n$???b')
  await updateData(session, { hash: '' })
  await mergeRun(env)
  assert.equal((await readData(session)).hitlReason, 'hash_mismatch')
  assert.equal(await readFile(session.note, 'utf8'), NOTE)
  console.log('  ✓ 空 hash → 当作不一致转 HITL')
}

await rm(home, { recursive: true, force: true })
console.log('\nMerge 层测试通过')
