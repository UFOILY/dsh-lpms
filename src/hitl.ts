/**
 * HITL entry (performed by the Dispatcher when it sees TSt = 100, AGENTS 8.1):
 *   - back up Note.txt to Note_Historical_Changes/HITL/Note_YYYY-MM-DD.txt.bak
 *     (same-day collisions: _1, _2, ...)
 *   - write Temporary/Note_WaitingHITL.txt = header + Note_Preview.txt
 *
 * If Note_WaitingHITL.txt already has content the HITL entry was already
 * prepared (e.g. a repeated Mission while waiting): do nothing.
 */
import { access, readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import type { DispatcherEnv } from './dispatcher.js'
import type { TransactionData } from './state.js'
import { writeAtomic } from './state.js'
import { localDate, localDateTime } from './time.js'
import { fillTemplate, wordingString } from './wording.js'

async function readOrNull(file: string): Promise<string | null> {
  try {
    return await readFile(file, { encoding: 'utf-8' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}

const BACKUP_NAME = /^Note_\d{4}-\d{2}-\d{2}(?:_\d+)?\.txt\.bak$/

/** Newest Note.txt backup in the HITL backup dir (by modification time), or null. */
export async function latestHitlBackup(dir: string): Promise<string | null> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return null
  }
  let best: { file: string; mtimeMs: number } | null = null
  for (const name of names) {
    if (!BACKUP_NAME.test(name)) continue
    const file = join(dir, name)
    try {
      const info = await stat(file)
      if (best === null || info.mtimeMs > best.mtimeMs) best = { file, mtimeMs: info.mtimeMs }
    } catch {
      /* ignore a disappearing file */
    }
  }
  return best === null ? null : best.file
}

export async function prepareHITL(env: DispatcherEnv, data: TransactionData): Promise<void> {
  const waiting = await readOrNull(env.paths.waitingHitl)
  if (waiting !== null && waiting.trim() !== '') return

  const noteText = (await readOrNull(env.paths.note)) ?? ''
  const date = localDate()
  let name = `Note_${date}.txt.bak`
  let n = 1
  while (await exists(join(env.paths.hitlBackupDir, name))) {
    name = `Note_${date}_${n}.txt.bak`
    n += 1
  }
  await writeAtomic(join(env.paths.hitlBackupDir, name), noteText)

  const preview = (await readOrNull(env.paths.preview)) ?? ''
  const code = typeof data.hitlReason === 'string' ? data.hitlReason : ''
  const reason = code === '' ? '' : wordingString(env.config.wording, `hitl.reasons.${code}`, code)
  const template = wordingString(env.config.wording, 'hitl.waitingHeader', '')
  const header =
    template === ''
      ? ''
      : fillTemplate(template, { time: localDateTime(), reason, reasonCode: code })
  await writeAtomic(env.paths.waitingHitl, header + preview)
}
