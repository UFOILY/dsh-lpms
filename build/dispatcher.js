import { buildSessionPaths, validateSessionID } from './config.js';
import { prepareHITL } from './hitl.js';
import { readData, TST, updateData, writePreview } from './state.js';
export const INVOCATIONS = ['note_submit', 'Mission', 'note_human_submit'];
export class DispatcherError extends Error {
    code;
    constructor(code, message) {
        super(message ?? code);
        this.name = 'DispatcherError';
        this.code = code;
    }
}
/** Validate the invocation identifier: note_submit | Mission | note_human_submit. */
export function validateInvocation(value) {
    if (typeof value !== 'string' || !INVOCATIONS.includes(value)) {
        throw new DispatcherError('invalid_invocation');
    }
    return value;
}
/**
 * Pure routing table: invocation type + current TSt -> next step.
 *
 * note_submit       : accepted only at TSt = 0 (starts a new transaction).
 * note_human_submit : accepted only at TSt = 100 (HITL pending).
 * Mission           : continues the transaction from whatever stage TSt names;
 *                     TSt = 0 stops the chain (e.g. after a failed Check Layer),
 *                     TSt = 100 returns to the waiting state.
 */
export function decide(invocation, tst) {
    switch (invocation) {
        case 'note_submit':
            if (tst === TST.Idle)
                return { kind: 'accept' };
            return { kind: 'reject', reason: 'transaction_in_progress' };
        case 'note_human_submit':
            if (tst === TST.WaitingHITL)
                return { kind: 'dispatch', layer: 'hitl_check' };
            return { kind: 'reject', reason: 'not_waiting_for_hitl' };
        case 'Mission':
            switch (tst) {
                case TST.Idle:
                    return { kind: 'stop' };
                case TST.PreviewSubmitted:
                    return { kind: 'dispatch', layer: 'check' };
                case TST.CheckDone:
                    return { kind: 'dispatch', layer: 'merge' };
                case TST.MergeDone:
                    return { kind: 'dispatch', layer: 'archive' };
                case TST.ArchiveDone:
                    return { kind: 'dispatch', layer: 'record' };
                case TST.RecordDone:
                    return { kind: 'dispatch', layer: 'reset' };
                case TST.WaitingHITL:
                    return { kind: 'wait' };
                case TST.HITLValidated:
                    return { kind: 'dispatch', layer: 'hitl_archive' };
                case TST.HITLArchived:
                    return { kind: 'dispatch', layer: 'record' };
                default:
                    return { kind: 'reject', reason: 'invalid_state' };
            }
    }
}
/** Build the session-scoped env plus the bound `dispatch` continuation. */
export function createDispatcherEnv(loaded, sessionIDRaw, layers) {
    const sessionID = validateSessionID(sessionIDRaw);
    const paths = buildSessionPaths(loaded.paths, sessionID, loaded.sessionOverrides);
    const runtime = { loaded, layers };
    return {
        sessionID,
        paths,
        globalPaths: loaded.paths,
        config: loaded.config,
        dispatch: (invocation, options = {}) => dispatch({
            invocation,
            sessionID,
            ...(options.previewText !== undefined ? { previewText: options.previewText } : {})
        }, runtime)
    };
}
/**
 * Run one dispatch. One tool invocation runs the whole chain synchronously:
 * the dispatched layer sets the next TSt and calls `env.dispatch('Mission')`
 * again in-process, until a layer returns without calling Mission (or the
 * chain reaches a waiting / terminal state).
 */
export async function dispatch(request, runtime) {
    const invocation = validateInvocation(request.invocation);
    const sessionID = validateSessionID(request.sessionID);
    const env = createDispatcherEnv(runtime.loaded, sessionID, runtime.layers);
    const data = await readData(env.paths);
    const step = decide(invocation, data.TSt);
    if (step.kind === 'reject')
        return { ok: false, reason: step.reason };
    if (step.kind === 'wait') {
        // HITL entry: the Dispatcher performs the backup + Note_WaitingHITL (8.1).
        await prepareHITL(env, data);
        return { ok: true, waiting: true };
    }
    if (step.kind === 'stop')
        return { ok: true };
    if (step.kind === 'accept') {
        if (typeof request.previewText !== 'string')
            return { ok: false, reason: 'missing_preview' };
        await writePreview(env.paths, request.previewText);
        await updateData(env.paths, { TSt: TST.PreviewSubmitted });
        await runtime.layers.run('check', env);
        return finish(env);
    }
    await runtime.layers.run(step.layer, env);
    return finish(env);
}
/** The chain may end in TSt = 0 (done) or TSt = 100 (waiting for HITL). */
async function finish(env) {
    const state = await readData(env.paths);
    return state.TSt === TST.WaitingHITL ? { ok: true, waiting: true } : { ok: true };
}
