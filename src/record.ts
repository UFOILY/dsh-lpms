/**
 * Record Layer (TSt = 4 or 102).
 *
 * Appends one JSON line to the global Log.txt recording the completed
 * transaction, then moves to TSt = 5 (→ Reset Layer).
 *
 * Log line: { time, session, event: "completed", via: "normal" | "hitl",
 *            retry, hash, hitlReason? }
 */
import type { DispatcherEnv } from './dispatcher.js'
import { appendLog } from './log.js'
import { readData, TST, updateData } from './state.js'
import { localDateTime } from './time.js'

export async function run(env: DispatcherEnv): Promise<void> {
  const data = await readData(env.paths)
  const entry: Record<string, unknown> = {
    time: localDateTime(),
    session: env.sessionID,
    event: 'completed',
    via: data.TSt === TST.HITLArchived ? 'hitl' : 'normal',
    retry: data.retry,
    hash: data.hash
  }
  if (typeof data.hitlReason === 'string') entry.hitlReason = data.hitlReason
  await appendLog(env.globalPaths.log, entry)
  await updateData(env.paths, { TSt: TST.RecordDone })
  await env.dispatch('Mission')
}
