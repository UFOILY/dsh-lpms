/**
 * Reset Layer (TSt = 5) — the terminal node of the transaction cycle.
 *
 * Clears the temporary request files to empty (0-byte) files, then overwrites
 * Temporary/Data.json with Config/Init_Data.json as a whole-file copy.
 * Never touches the Configuration JSON, the permanent HITL backup, archives or
 * the log. Does not invoke the Dispatcher afterwards.
 */
import type { DispatcherEnv } from './dispatcher.js'
import { resetData, writeAtomic } from './state.js'

export async function run(env: DispatcherEnv): Promise<void> {
  await writeAtomic(env.paths.preview, '')
  await writeAtomic(env.paths.waitingHitl, '')
  await resetData(env.paths, env.globalPaths.initData)
}
