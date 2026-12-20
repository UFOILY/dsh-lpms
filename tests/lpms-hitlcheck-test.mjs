import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const base = buildBaseUrl
const { loadConfigSync } = await import(base + 'config.js')
const { createSession } = await import(base + 'session.js')
const { readData, updateData, TST } = await import(base + 'state.js')
const { createDispatcherEnv, dispatch } = await import(base + 'dispatcher.js')
const { run: hitlCheckRun, HitlCheckRejectedError } = await import(base + 'hitl_check.js')
const { latestHitlBackup } = await import(base + 'hitl.js')

const home = await mkdtemp(join(tmpdir(), 'lpms-hitlcheck-'))
await mkdir(join(home, 'Config'), { recursive: true })
await writeFile(join(home, 'Config', 'Init_Data.json'), JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2))
await writeFile(join(home, 'Config', 'custom_config.json'), await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
process.env.LPMS_HOME = home
const loaded = loadConfigSync()
const sid = 'session-hitl'
const session = await createSession(loaded, sid)
const calls = []
const layers = { async run(layer) { calls.push(layer) } }
const env = createDispatcherEnv(loaded, sid, layers)

const GOOD = '####重点记忆:\n- alpha memory.\n'
await writeFile(session.note, GOOD, 'utf8')
await writeFile(session.preview, '#!!!重点记忆\n@///覆盖\n<---Reason:x\n$???new', 'utf8')
await updateData(session, { TSt: TST.WaitingHITL, hitlReason: 'overwrite' })
await dispatch({ invocation: 'Mission', sessionID: sid }, { loaded, layers })
const backups = await readdir(session.hitlBackupDir)
assert.equal(backups.length, 1)
assert.equal(await readFile(join(session.hitlBackupDir, backups[0]), 'utf8'), GOOD)
assert.equal(await latestHitlBackup(session.hitlBackupDir), join(session.hitlBackupDir, backups[0]))
console.log('  ✓ 进入 HITL 已建备份与 WaitingHITL')

// 格式合法 → TSt=101 → Mission → hitl_archive
calls.length = 0
await hitlCheckRun(env)
assert.equal((await readData(session)).TSt, 101)
assert.deepEqual(calls, ['hitl_archive'])
console.log('  ✓ HITL Check 通过：TSt=101、派发 hitl_archive')

// 格式非法 → 恢复备份、TSt 保持 100、不新增备份
await updateData(session, { TSt: TST.WaitingHITL })
await writeFile(session.note, '- orphan line before any header\n', 'utf8')
await assert.rejects(() => hitlCheckRun(env), (err) => {
  assert.ok(err instanceof HitlCheckRejectedError)
  assert.match(err.message, /格式不合法/)
  assert.match(err.message, /已从 HITL 备份恢复/)
  return true
})
assert.equal(await readFile(session.note, 'utf8'), GOOD, 'Note.txt 应从备份恢复')
let d = await readData(session)
assert.equal(d.TSt, 100)
assert.equal((await readdir(session.hitlBackupDir)).length, 1, '不应新增备份')
const waiting = await readFile(session.waitingHitl, 'utf8')
assert.match(waiting, /等待人工合并的修改/)
console.log('  ✓ HITL Check 失败：备份恢复、TSt=100、WaitingHITL 不变')

// 重复分区名 → 非法 → 恢复
await writeFile(session.note, '####s:\n- a\n\n####s:\n- b\n', 'utf8')
await assert.rejects(() => hitlCheckRun(env), /格式不合法/)
assert.equal(await readFile(session.note, 'utf8'), GOOD)
console.log('  ✓ HITL Check 同样拒绝重复分区名')

// 修正后再次通过
await hitlCheckRun(env)
assert.equal((await readData(session)).TSt, 101)
console.log('  ✓ 修正后可再次通过（TSt=101）')

await rm(home, { recursive: true, force: true })
console.log('\nHITL Check 测试通过')
