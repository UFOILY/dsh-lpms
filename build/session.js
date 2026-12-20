/** Session paths and the `/lpms-new` session-folder operation. */
import { access } from 'node:fs/promises';
import { buildSessionPaths } from './config.js';
import { ensureGlobalLayout, ensureSessionLayout } from './state.js';
export function sessionPathsFor(loaded, sessionID) {
    return buildSessionPaths(loaded.paths, sessionID, loaded.sessionOverrides);
}
/** Whether this session's folder exists. Read-only; never creates anything. */
export async function sessionExists(session) {
    try {
        await access(session.dir);
        return true;
    }
    catch {
        return false;
    }
}
/**
 * `/lpms-new`: create the global layout and this session's folder skeleton.
 * Idempotent — existing files are left untouched.
 */
export async function createSession(loaded, sessionID) {
    await ensureGlobalLayout(loaded.paths);
    const session = sessionPathsFor(loaded, sessionID);
    await ensureSessionLayout(session, loaded.paths.initData);
    return session;
}
