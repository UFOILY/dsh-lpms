import { readFile } from 'node:fs/promises';
import { DEFAULT_MAX_CHARS, validateSessionID } from './config.js';
import { dispatch } from './dispatcher.js';
import { createLpmsSchedule, deleteLpmsSchedule, isValidDailyTime, listLpmsSchedules, syncLpmsSchedulePrompts } from './schedule.js';
import { TST, readData, writeAtomic } from './state.js';
import { sessionExists, sessionPathsFor } from './session.js';
import { countChars } from './text.js';
async function readOrNull(file) {
    try {
        return await readFile(file, { encoding: 'utf-8' });
    }
    catch (error) {
        if (error.code === 'ENOENT')
            return null;
        throw error;
    }
}
function sendJson(res, status, body) {
    const text = JSON.stringify(body);
    res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store'
    });
    res.end(text);
}
async function readJsonBody(req, limit = 1_000_000) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        size += buffer.length;
        if (size > limit)
            throw new Error('payload_too_large');
        chunks.push(buffer);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf-8'));
}
async function readUiState(loaded, schedule, sessionID) {
    const max = loaded.config.maxChars;
    const session = sessionPathsFor(loaded, sessionID);
    let schedules = [];
    if (schedule !== undefined) {
        try {
            schedules = await listLpmsSchedules(schedule, sessionID);
        }
        catch {
            schedules = [];
        }
    }
    const common = {
        injectionPrompt: loaded.config.injectionPrompt,
        memoryTaskPrompt: loaded.config.memoryTaskPrompt,
        scheduleAvailable: schedule !== undefined,
        schedules
    };
    if (!(await sessionExists(session))) {
        return {
            ok: true,
            exists: false,
            TSt: 0,
            hitlReason: null,
            note: '',
            waitingHitl: '',
            used: 0,
            max,
            editable: false,
            ...common
        };
    }
    const data = await readData(session);
    const note = (await readOrNull(session.note)) ?? '';
    const waitingHitl = data.TSt === TST.WaitingHITL ? ((await readOrNull(session.waitingHitl)) ?? '') : '';
    return {
        ok: true,
        exists: true,
        TSt: data.TSt,
        hitlReason: typeof data.hitlReason === 'string' ? data.hitlReason : null,
        note,
        waitingHitl,
        used: countChars(note),
        max,
        editable: data.TSt === TST.WaitingHITL,
        ...common
    };
}
function errorMessage(error) {
    return error instanceof Error ? error.message : String(error);
}
/** Validate the sessionID in a parsed body; sends the response and returns null when invalid. */
function requireSessionFromUrl(req, res) {
    const url = new URL(req.url ?? '/', 'http://lpms.local');
    try {
        return validateSessionID(url.searchParams.get('sessionID') ?? '');
    }
    catch {
        sendJson(res, 400, { ok: false, error: 'invalid_session' });
        return null;
    }
}
export function registerUiRoutes(host, options) {
    const { loaded, layers, schedule } = options;
    const stateHandler = async (req, res) => {
        try {
            const sessionID = requireSessionFromUrl(req, res);
            if (sessionID === null)
                return;
            sendJson(res, 200, await readUiState(loaded, schedule, sessionID));
        }
        catch (error) {
            sendJson(res, 500, { ok: false, error: errorMessage(error) });
        }
    };
    const submitHandler = async (req, res) => {
        try {
            if (req.method !== 'POST') {
                sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
                return;
            }
            let body;
            try {
                body = await readJsonBody(req);
            }
            catch {
                sendJson(res, 400, { ok: false, error: 'invalid_json' });
                return;
            }
            const input = body;
            let sessionID;
            try {
                sessionID = validateSessionID(input?.sessionID);
            }
            catch {
                sendJson(res, 400, { ok: false, error: 'invalid_session' });
                return;
            }
            if (typeof input?.note !== 'string') {
                sendJson(res, 400, { ok: false, error: 'missing_note' });
                return;
            }
            const session = sessionPathsFor(loaded, sessionID);
            if (!(await sessionExists(session))) {
                sendJson(res, 409, { ok: false, error: 'no_session' });
                return;
            }
            const data = await readData(session);
            if (data.TSt !== TST.WaitingHITL) {
                sendJson(res, 409, { ok: false, error: 'not_waiting_for_hitl' });
                return;
            }
            await writeAtomic(session.note, input.note);
            try {
                await dispatch({ invocation: 'note_human_submit', sessionID }, { loaded, layers });
            }
            catch (error) {
                sendJson(res, 200, {
                    ok: false,
                    error: errorMessage(error),
                    state: await readUiState(loaded, schedule, sessionID)
                });
                return;
            }
            sendJson(res, 200, { ok: true, state: await readUiState(loaded, schedule, sessionID) });
        }
        catch (error) {
            sendJson(res, 500, { ok: false, error: errorMessage(error) });
        }
    };
    const configHandler = async (req, res) => {
        try {
            if (req.method !== 'POST') {
                sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
                return;
            }
            let body;
            try {
                body = await readJsonBody(req);
            }
            catch {
                sendJson(res, 400, { ok: false, error: 'invalid_json' });
                return;
            }
            const input = body;
            let sessionID;
            try {
                sessionID = validateSessionID(input?.sessionID);
            }
            catch {
                sendJson(res, 400, { ok: false, error: 'invalid_session' });
                return;
            }
            let nextMax;
            if (input !== null && Object.prototype.hasOwnProperty.call(input, 'maxChars')) {
                const raw = input.maxChars;
                let candidate;
                if (raw === null ||
                    raw === undefined ||
                    (typeof raw === 'string' && raw.trim() === '') ||
                    raw === '') {
                    candidate = DEFAULT_MAX_CHARS;
                }
                else if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1) {
                    candidate = raw;
                }
                else if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) {
                    candidate = Number(raw.trim());
                }
                else {
                    sendJson(res, 400, { ok: false, error: 'invalid_max_chars' });
                    return;
                }
                const session = sessionPathsFor(loaded, sessionID);
                let used = 0;
                if (await sessionExists(session)) {
                    const text = await readOrNull(session.note);
                    used = text === null ? 0 : countChars(text);
                }
                // Must be strictly greater than the current Note.txt character count + 1.
                if (!(candidate > used + 1)) {
                    sendJson(res, 400, { ok: false, error: 'max_chars_too_small', used });
                    return;
                }
                nextMax = candidate;
            }
            let nextInjection;
            if (input !== null && Object.prototype.hasOwnProperty.call(input, 'injectionPrompt')) {
                const value = input.injectionPrompt;
                if (typeof value !== 'string' || value.trim() === '' || !value.includes('{text}')) {
                    sendJson(res, 400, { ok: false, error: 'invalid_injection_prompt' });
                    return;
                }
                nextInjection = value;
            }
            let nextTaskPrompt;
            if (input !== null && Object.prototype.hasOwnProperty.call(input, 'memoryTaskPrompt')) {
                const value = input.memoryTaskPrompt;
                if (typeof value !== 'string' || value.trim() === '') {
                    sendJson(res, 400, { ok: false, error: 'invalid_task_prompt' });
                    return;
                }
                nextTaskPrompt = value;
            }
            if (nextMax === undefined && nextInjection === undefined && nextTaskPrompt === undefined) {
                sendJson(res, 400, { ok: false, error: 'nothing_to_save' });
                return;
            }
            const configText = await readOrNull(loaded.paths.config);
            let configJson = {};
            if (configText !== null && configText.trim() !== '') {
                const parsed = JSON.parse(configText);
                if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    throw new Error('config root must be a JSON object');
                }
                configJson = parsed;
            }
            if (nextMax !== undefined)
                configJson.maxChars = nextMax;
            if (nextInjection !== undefined)
                configJson.injectionPrompt = nextInjection;
            if (nextTaskPrompt !== undefined)
                configJson.memoryTaskPrompt = nextTaskPrompt;
            await writeAtomic(loaded.paths.config, JSON.stringify(configJson, null, 2) + '\n');
            // Reflect the change in memory so subsequent transactions use it immediately.
            const nextConfig = {
                ...loaded.config,
                ...(nextMax !== undefined ? { maxChars: nextMax } : {}),
                ...(nextInjection !== undefined ? { injectionPrompt: nextInjection } : {}),
                ...(nextTaskPrompt !== undefined ? { memoryTaskPrompt: nextTaskPrompt } : {})
            };
            loaded.config = nextConfig;
            if (nextTaskPrompt !== undefined && schedule !== undefined) {
                try {
                    await syncLpmsSchedulePrompts(schedule, nextTaskPrompt);
                }
                catch {
                    /* best effort: existing tasks keep their old prompt */
                }
            }
            sendJson(res, 200, { ok: true, state: await readUiState(loaded, schedule, sessionID) });
        }
        catch (error) {
            sendJson(res, 500, { ok: false, error: errorMessage(error) });
        }
    };
    const scheduleCreateHandler = async (req, res) => {
        try {
            if (req.method !== 'POST') {
                sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
                return;
            }
            if (schedule === undefined) {
                sendJson(res, 503, { ok: false, error: 'schedule_unavailable' });
                return;
            }
            let body;
            try {
                body = await readJsonBody(req);
            }
            catch {
                sendJson(res, 400, { ok: false, error: 'invalid_json' });
                return;
            }
            const input = body;
            let sessionID;
            try {
                sessionID = validateSessionID(input?.sessionID);
            }
            catch {
                sendJson(res, 400, { ok: false, error: 'invalid_session' });
                return;
            }
            if (!isValidDailyTime(input?.time)) {
                sendJson(res, 400, { ok: false, error: 'invalid_time' });
                return;
            }
            await createLpmsSchedule(schedule, sessionID, input.time, loaded.config.memoryTaskPrompt);
            sendJson(res, 200, { ok: true, schedules: await listLpmsSchedules(schedule, sessionID) });
        }
        catch (error) {
            sendJson(res, 500, { ok: false, error: errorMessage(error) });
        }
    };
    const scheduleDeleteHandler = async (req, res) => {
        try {
            if (req.method !== 'POST') {
                sendJson(res, 405, { ok: false, error: 'method_not_allowed' });
                return;
            }
            if (schedule === undefined) {
                sendJson(res, 503, { ok: false, error: 'schedule_unavailable' });
                return;
            }
            let body;
            try {
                body = await readJsonBody(req);
            }
            catch {
                sendJson(res, 400, { ok: false, error: 'invalid_json' });
                return;
            }
            const input = body;
            let sessionID;
            try {
                sessionID = validateSessionID(input?.sessionID);
            }
            catch {
                sendJson(res, 400, { ok: false, error: 'invalid_session' });
                return;
            }
            if (typeof input?.id !== 'string' || input.id === '') {
                sendJson(res, 400, { ok: false, error: 'invalid_id' });
                return;
            }
            const removed = await deleteLpmsSchedule(schedule, sessionID, input.id);
            if (!removed) {
                sendJson(res, 404, { ok: false, error: 'schedule_not_found' });
                return;
            }
            sendJson(res, 200, { ok: true, schedules: await listLpmsSchedules(schedule, sessionID) });
        }
        catch (error) {
            sendJson(res, 500, { ok: false, error: errorMessage(error) });
        }
    };
    const disposers = [
        host.register({ kind: 'exact', path: '/lpms/api/state', handler: stateHandler }),
        host.register({ kind: 'exact', path: '/lpms/api/submit', handler: submitHandler }),
        host.register({ kind: 'exact', path: '/lpms/api/config', handler: configHandler }),
        host.register({ kind: 'exact', path: '/lpms/api/schedules', handler: scheduleCreateHandler }),
        host.register({ kind: 'exact', path: '/lpms/api/schedules/delete', handler: scheduleDeleteHandler })
    ];
    return () => {
        for (const dispose of disposers) {
            try {
                dispose();
            }
            catch {
                /* disposal is best effort */
            }
        }
    };
}
