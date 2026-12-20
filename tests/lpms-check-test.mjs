import { buildBaseUrl, repoPath, repoFileUrl } from './_repo.mjs'
﻿import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

const base = buildBaseUrl
const { loadConfigSync } = await import(base + 'config.js')
const { createSession, sessionPathsFor } = await import(base + 'session.js')
const { readData, updateData, TST } = await import(base + 'state.js')
const { createDispatcherEnv, dispatch } = await import(base + 'dispatcher.js')
const { run: checkRun, CheckRejectedError } = await import(base + 'check.js')
const { parseSubmission } = await import(base + 'dsl.js')
const { parseNote } = await import(base + 'note.js')
const { planMerge } = await import(base + 'plan.js')
const { similarity } = await import(base + 'similarity.js')
const { prepareHITL } = await import(base + 'hitl.js')

const home = await mkdtemp(join(tmpdir(), 'lpms-check-'))
await mkdir(join(home, 'Config'), { recursive: true })
await writeFile(join(home, 'Config', 'Init_Data.json'), JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2))
await writeFile(join(home, 'Config', 'custom_config.json'), await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
process.env.LPMS_HOME = home
const loaded = loadConfigSync()
const sid = 'session-check'
const session = await createSession(loaded, sid)
const layers = { async run() {} }
const env = createDispatcherEnv(loaded, sid, layers)

// ---- DSL parse ----
const p1 = parseSubmission('#!!!ignored\n@///增分区\n<---Reason:new\n$???我的新分区')
assert.equal(p1.ok, true)
assert.equal(p1.blocks[0].type, '增分区')
assert.equal(p1.blocks[0].content, '我的新分区')
const p2 = parseSubmission('#!!!s\n@///覆盖全部记忆\n$???whole')
assert.equal(p2.ok, true)
assert.equal(p2.blocks[0].type, '覆盖')
assert.equal(parseSubmission('#!!!s\n@///重写\n$???x').ok, false)
console.log('  ✓ DSL：增分区 / 覆盖别名 / 重写缺原记忆被拒')

// ---- similarity ----
assert.ok(similarity('雷点：叫我「大肥鱼」。认「直球鱼」。', '雷点：叫我「大肥鱼」，认「直球鱼」。') >= 0.95)
assert.ok(similarity('alpha memory', '完全无关的一句话') < 0.6)
console.log('  ✓ 相似度：标点差异过 0.95，无关句不过')

// ---- planMerge ----
const doc = parseNote('####重点记忆:\n- alpha\n- beta\n\n####我们的羁绊:\n- gamma\n')
const a = planMerge(doc, parseSubmission('#!!!重点记忆\n@///增加\n$???delta').blocks, 0.95)
assert.equal(a.ok, true); assert.deepEqual(a.merged.sections[0].lines, ['- alpha', '- beta', '- delta'])
const b = planMerge(doc, parseSubmission('#!!!x\n@///增分区\n$???新分区\n#!!!新分区\n@///增加\n$???item').blocks, 0.95)
assert.equal(b.ok, true); assert.deepEqual(b.merged.sections.map(s => s.name), ['重点记忆', '我们的羁绊', '新分区']); assert.deepEqual(b.merged.sections[2].lines, ['- item'])
const c = planMerge(doc, parseSubmission('#!!!重点记忆\n@///增加\n$???x\n#!!!x\n@///增分区\n$???重点记忆').blocks, 0.95)
assert.equal(c.ok, false); assert.match(c.errors.join(' '), /已存在/)
const d = planMerge(doc, parseSubmission('#!!!重点记忆\n@///重写\n&\\\\\\beta\n$???BETA').blocks, 0.95)
assert.equal(d.ok, true); assert.deepEqual(d.merged.sections[0].lines, ['- alpha', '- BETA'])
const e = planMerge(doc, parseSubmission('#!!!没有这个分区\n@///增加\n$???x').blocks, 0.95)
assert.equal(e.ok, false); assert.match(e.errors.join(' '), /不存在/)
const f = planMerge(doc, parseSubmission('#!!!我们的羁绊\n@///覆盖\n$???whole').blocks, 0.95)
assert.equal(f.ok, true); assert.equal(f.hasOverwrite, true); assert.deepEqual(f.merged.sections[1].lines, ['- whole'])
// 重复行导致多匹配
const dupDoc = parseNote('####s:\n- same line\n- same line\n')
const g = planMerge(dupDoc, parseSubmission('#!!!s\n@///重写\n&\\\\\\same line\n$???new').blocks, 0.95)
assert.equal(g.ok, false); assert.match(g.errors.join(' '), /同时匹配到 2 条/)
console.log('  ✓ planMerge：增加/增分区/重写/覆盖/不存在的分区/多匹配')

// ---- Check success ----
const NOTE = '####重点记忆:\n- alpha\n- beta\n'
await writeFile(session.note, NOTE, 'utf8')
await writeFile(session.preview, '#!!!重点记忆\n@///增加\n<---Reason:添加\n$???gamma\n', 'utf8')
await updateData(session, { TSt: TST.PreviewSubmitted })
await checkRun(env)
const d1 = await readData(session)
assert.equal(d1.TSt, 2)
assert.equal(d1.hash, createHash('sha256').update(NOTE, 'utf8').digest('hex'))
assert.equal(await readFile(session.note, 'utf8'), NOTE, 'Check 不得改 Note.txt')
console.log('  ✓ Check 成功：TSt=2、写入 hash、Note.txt 未改')

// ---- Check 失败（重试）----
const bad = '#!!!重点记忆\n@///增加\n$???x\n#!!!none\n@///增加\n$???y\n'
const resetAttempt = async () => { await writeFile(session.preview, bad, 'utf8'); await updateData(session, { TSt: TST.PreviewSubmitted }) }
await resetAttempt()
await assert.rejects(() => checkRun(env), (err) => {
  assert.ok(err instanceof CheckRejectedError)
  assert.match(err.message, /失败次数 1\/3/)
  assert.match(err.message, /分区「none」不存在/)
  return true
})
let s = await readData(session)
assert.equal(s.TSt, 0); assert.equal(s.retry, 1)
console.log('  ✓ Check 失败第 1 次：TSt=0、retry=1、带明细')

await resetAttempt(); await assert.rejects(() => checkRun(env))
await resetAttempt(); await assert.rejects(() => checkRun(env), /重试上限|人工处理/)
s = await readData(session)
assert.equal(s.TSt, 100); assert.equal(s.retry, 3); assert.equal(s.hitlReason, 'retry_limit')
const waiting = await readFile(session.waitingHitl, 'utf8')
assert.match(waiting, /等待人工合并的修改/)
assert.match(waiting, /重试超限/)
assert.match(waiting, /#!!!重点记忆/)
const backups = await readdir(session.hitlBackupDir)
assert.equal(backups.length, 1); assert.match(backups[0], /^Note_\d{4}-\d{2}-\d{2}\.txt\.bak$/)
assert.equal(await readFile(join(session.hitlBackupDir, backups[0]), 'utf8'), NOTE)
console.log('  ✓ 第 3 次失败：TSt=100、hitlReason=retry_limit、WaitingHITL 头部+原文、Note 备份已建')

// ---- 同日第二次 HITL：_1 后缀，重复等待不重复备份 ----
await prepareHITL(env, await readData(session))
assert.equal((await readdir(session.hitlBackupDir)).length, 1, '等待中重复调用不重复备份')
await writeFile(session.waitingHitl, '', 'utf8')
await updateData(session, { TSt: TST.WaitingHITL })
await dispatch({ invocation: 'Mission', sessionID: sid }, { loaded, layers })
const backups2 = await readdir(session.hitlBackupDir)
assert.equal(backups2.length, 2)
assert.ok(backups2.some(n => /^Note_\d{4}-\d{2}-\d{2}_1\.txt\.bak$/.test(n)))
console.log('  ✓ 第二次进入 HITL 用 _1 后缀；WaitingHITL 非空时不重复备份')

// ---- Note.txt 格式不合法 ----
await writeFile(session.note, '- orphan line\n', 'utf8')
await writeFile(session.preview, '#!!!s\n@///增加\n$???x', 'utf8')
await updateData(session, { TSt: TST.PreviewSubmitted, retry: 0, hitlReason: '' })
await assert.rejects(() => checkRun(env), /格式不合法/)
console.log('  ✓ Note.txt 格式不合法 → Check 失败')

// ---- 空 Note.txt 合法 + 增分区 ----
await writeFile(session.note, '', 'utf8')
await writeFile(session.preview, '#!!!ignored\n@///增分区\n<---Reason:first\n$???我的分区', 'utf8')
await updateData(session, { TSt: TST.PreviewSubmitted, retry: 0, hash: '' })
await checkRun(env)
assert.equal((await readData(session)).TSt, 2)
assert.equal((await readData(session)).hash, createHash('sha256').update('', 'utf8').digest('hex'))
console.log('  ✓ 空 Note.txt 合法；增分区可做第一个分区')

// ---- 容量超限 ----
const home2 = await mkdtemp(join(tmpdir(), 'lpms-cap-'))
await mkdir(join(home2, 'Config'), { recursive: true })
await writeFile(join(home2, 'Config', 'Init_Data.json'), JSON.stringify({ TSt: 0, hash: '', retry: 0 }, null, 2))
const cfg = JSON.parse(await readFile(repoPath('Config', 'custom_config.json'), 'utf8'))
cfg.maxChars = 30
await writeFile(join(home2, 'Config', 'custom_config.json'), JSON.stringify(cfg))
process.env.LPMS_HOME = home2
const loaded2 = loadConfigSync()
const sess2 = await createSession(loaded2, 'session-cap')
const env2 = createDispatcherEnv(loaded2, 'session-cap', layers)
await writeFile(sess2.note, '####s:\n- ' + 'x'.repeat(20) + '\n', 'utf8')
await writeFile(sess2.preview, '#!!!s\n@///增加\n$???yyyyyyyyyy', 'utf8')
await updateData(sess2, { TSt: TST.PreviewSubmitted })
await assert.rejects(() => checkRun(env2), /超过上限 30 字/)
console.log('  ✓ 合并后超过 maxChars → Check 失败')

// 覆盖计入 maxChars
const merged = planMerge(parseNote('####s:\n- ' + 'x'.repeat(20) + '\n'), parseSubmission('#!!!s\n@///覆盖\n$???' + 'y'.repeat(40)).blocks, 0.95)
assert.equal(merged.ok, true)
const { docCharCount } = await import(base + 'note.js')
assert.ok(docCharCount(merged.merged) > 30)
console.log('  ✓ 覆盖块照常计入 maxChars')

await rm(home, { recursive: true, force: true })
await rm(home2, { recursive: true, force: true })
console.log('\nCheck 层测试全部通过')
