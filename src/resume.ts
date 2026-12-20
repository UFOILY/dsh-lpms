/**
 * Resume operation (`/lpms-resume`): the user abandons the current transaction.
 *
 * Records an `iresume` line in Log.txt, then enters the Reset Layer directly.
 * The abandoned transaction is never continued; the permanent HITL backup is
 * left untouched.
 */
import type { DispatcherEnv } from './dispatcher.js'
import { appendLog } from './log.js'
import { run as resetRun } from './reset.js'
import { readData } from './state.js'
import { localDateTime } from './time.js'

export async function resume(env: DispatcherEnv): Promise<void> {
  const data = await readData(env.paths)
  await appendLog(env.globalPaths.log, {
    time: localDateTime(),
    session: env.sessionID,
    event: 'iresume',
    TSt: data.TSt,
    retry: data.retry
  })
  await resetRun(env)
}
