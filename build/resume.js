import { appendLog } from './log.js';
import { run as resetRun } from './reset.js';
import { readData } from './state.js';
import { localDateTime } from './time.js';
export async function resume(env) {
    const data = await readData(env.paths);
    await appendLog(env.globalPaths.log, {
        time: localDateTime(),
        session: env.sessionID,
        event: 'iresume',
        TSt: data.TSt,
        retry: data.retry
    });
    await resetRun(env);
}
