/**
 * Archive Layer (TSt = 3).
 *
 * Archives the completed Temporary/Note_Preview.txt as
 * Note_Historical_Changes/YYYY-MM-DD.txt. Same-day collisions use
 * YYYY-MM-DD-1.txt, YYYY-MM-DD-2.txt, ... and never overwrite an existing file.
 *
 * The same helper is shared with the HITL Archive Layer.
 */
import { access, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { DispatcherEnv } from './dispatcher.js'
import { TST, updateData, writeAtomic } from './state.js'
import { localDate } from './time.js'

async function exists(file: string): Promise<boolean> {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}

/** Write `text` to the next free archive file; returns the file path. */
export async function archiveContent(env: DispatcherEnv, text: string): Promise<string> {
  const date = localDate()
  let name = `${date}.txt`
  let n = 1
  while (await exists(join(env.paths.historicalDir, name))) {
    name = `${date}-${n}.txt`
    n += 1
  }
  const file = join(env.paths.historicalDir, name)
  await writeAtomic(file, text)
  return file
}

export async function run(env: DispatcherEnv): Promise<void> {
  const previewText = await readFile(env.paths.preview, { encoding: 'utf-8' })
  await archiveContent(env, previewText)
  await updateData(env.paths, { TSt: TST.ArchiveDone })
  await env.dispatch('Mission')
}
