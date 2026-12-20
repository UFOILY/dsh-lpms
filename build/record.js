import { appendLog } from './log.js';
import { readData, TST, updateData } from './state.js';
import { localDateTime } from './time.js';
export async function run(env) {
    const data = await readData(env.paths);
    const entry = {
        time: localDateTime(),
        session: env.sessionID,
        event: 'completed',
        via: data.TSt === TST.HITLArchived ? 'hitl' : 'normal',
        retry: data.retry,
        hash: data.hash
    };
    if (typeof data.hitlReason === 'string')
        entry.hitlReason = data.hitlReason;
    await appendLog(env.globalPaths.log, entry);
    await updateData(env.paths, { TSt: TST.RecordDone });
    await env.dispatch('Mission');
}
