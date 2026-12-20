/**
 * LPMS scheduled memory-consolidation tasks.
 *
 * Supports both generations of the DSH `schedule` service:
 *   - legacy Session-bound API: create(sessionId, { title, prompt, daily }),
 *     list({ sessionId }), delete({ sessionId, id }), update({ ... })
 *   - current Host-task API: create({ title, prompt, timing, target }),
 *     edit({ id, action, ... }), catalog()
 *
 * LPMS only manages tasks whose title starts with `LPMS memory` and whose
 * destination is the current Session; other DSH reminders are never shown,
 * edited or deleted here.
 */
import { localTimeZone } from './time.js';
export const LPMS_SCHEDULE_PREFIX = 'LPMS memory';
export function isLpmsScheduleTitle(title) {
    return typeof title === 'string' && title.startsWith(LPMS_SCHEDULE_PREFIX);
}
/** The newer Host-task API exposes `edit`; the legacy Session-bound API does not. */
export function isHostTaskScheduleService(schedule) {
    return typeof schedule.edit === 'function';
}
/** HH:MM (00:00-23:59). */
export function isValidDailyTime(value) {
    return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
function timeOf(record) {
    const raw = typeof record.time === 'string' ? record.time : '';
    return /^\d{2}:\d{2}/.test(raw) ? raw.slice(0, 5) : '';
}
function isActive(entry) {
    return entry.status === undefined || entry.status === 'active';
}
/** Destination Session of a task: legacy `sessionId`, or the current `target` for an existing Session. */
function destinationOf(entry) {
    if (typeof entry.sessionId === 'string')
        return entry.sessionId;
    const target = entry.target;
    if (target !== undefined && target !== null && target.kind === 'session' && typeof target.sessionId === 'string') {
        return target.sessionId;
    }
    return undefined;
}
function editFailureCode(result) {
    if (result !== null && typeof result === 'object' && 'code' in result) {
        const code = result.code;
        if (typeof code === 'string')
            return code;
    }
    return undefined;
}
export async function listLpmsSchedules(schedule, sessionID) {
    const entries = await schedule.catalog();
    return entries
        .filter((entry) => isLpmsScheduleTitle(entry.title) &&
        destinationOf(entry) === sessionID &&
        isActive(entry))
        .map((entry) => ({ id: entry.id, time: timeOf(entry), title: entry.title }))
        .sort((a, b) => a.time.localeCompare(b.time) || a.id.localeCompare(b.id));
}
export async function createLpmsSchedule(schedule, sessionID, time, prompt) {
    const title = `${LPMS_SCHEDULE_PREFIX} ${time}`;
    const daily = { time: time + ':00', time_zone: localTimeZone() };
    if (isHostTaskScheduleService(schedule)) {
        await schedule.create({
            title,
            prompt,
            timing: { kind: 'daily', daily },
            target: { kind: 'session', sessionId: sessionID }
        });
        return;
    }
    await schedule.create(sessionID, { title, prompt, daily });
}
export async function deleteLpmsSchedule(schedule, sessionID, id) {
    const entries = await schedule.catalog();
    const target = entries.find((entry) => entry.id === id && isLpmsScheduleTitle(entry.title) && destinationOf(entry) === sessionID);
    if (target === undefined)
        return false;
    if (isHostTaskScheduleService(schedule)) {
        const result = await schedule.edit({ id, action: 'delete' });
        const code = editFailureCode(result);
        if (code === 'schedule_not_found')
            return false;
        if (code !== undefined)
            throw new Error(code);
        return true;
    }
    await schedule.delete({ sessionId: sessionID, id });
    return true;
}
/** After the configured task prompt changed, update every active LPMS task. */
export async function syncLpmsSchedulePrompts(schedule, prompt) {
    const entries = await schedule.catalog();
    if (isHostTaskScheduleService(schedule)) {
        for (const entry of entries) {
            if (!isActive(entry) || !isLpmsScheduleTitle(entry.title))
                continue;
            if (entry.prompt === prompt)
                continue;
            try {
                await schedule.edit({ id: entry.id, action: 'update', patch: { prompt } });
            }
            catch {
                /* best effort: a task that ended or was edited concurrently is left as-is */
            }
        }
        return;
    }
    const update = schedule.update;
    if (typeof update !== 'function')
        return;
    const sessionIds = new Set();
    for (const entry of entries) {
        if (!isActive(entry) || !isLpmsScheduleTitle(entry.title))
            continue;
        const sessionId = destinationOf(entry);
        if (sessionId !== undefined)
            sessionIds.add(sessionId);
    }
    for (const sessionId of sessionIds) {
        const records = await schedule.list({ sessionId });
        for (const record of records) {
            if (!isLpmsScheduleTitle(record.title))
                continue;
            if (record.prompt === prompt)
                continue;
            try {
                await update({ sessionId, id: record.id, expected: record, prompt });
            }
            catch {
                /* best effort: a task that ended or was edited concurrently is left as-is */
            }
        }
    }
}
