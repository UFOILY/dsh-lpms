/**
 * HITL Archive Layer (TSt = 101).
 *
 * Archives the human-approved request (Temporary/Note_WaitingHITL.txt) as
 * Note_Historical_Changes/YYYY-MM-DD.txt (same-day collision suffix as the
 * normal Archive Layer), then clears the original file to 0 bytes.
 * On success: TSt = 102, then Mission (→ Record Layer).
 */
import { readFile } from 'node:fs/promises'
import { archiveContent } from './archive.js'
import type { DispatcherEnv } from './dispatcher.js'
import { TST, updateData, writeAtomic } from './state.js'

export async function run(env: DispatcherEnv): Promise<void> {
  const waitingText = await readFile(env.paths.waitingHitl, { encoding: 'utf-8' })
  await archiveContent(env, waitingText)
  await writeAtomic(env.paths.waitingHitl, '')
  await updateData(env.paths, { TSt: TST.HITLArchived })
  await env.dispatch('Mission')
}
