import { resetData, writeAtomic } from './state.js';
export async function run(env) {
    await writeAtomic(env.paths.preview, '');
    await writeAtomic(env.paths.waitingHitl, '');
    await resetData(env.paths, env.globalPaths.initData);
}
