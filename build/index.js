/**
 * DSH-LPMS plugin entry.
 *
 * Registers:
 *   - tools: note_view, note_submit, note_human_submit
 *   - commands: /lpms-new, /lpms-resume
 *   - a system-prompt section carrying the current session's Note.txt
 *
 * Every call is bound to the DSH session identity (the calling agent's id).
 * Session data lives in R/Sessions/<sessionID>/; Config/ and Log.txt are global.
 * All wording comes from Config/custom_config.json#wording.
 */
import { readFileSync, statSync } from 'node:fs';
import { DEFAULT_NOTE_SUBMIT_PARAM, DEFAULT_NOTE_SUBMIT_PROMPT, loadConfigSync, validateSessionID } from './config.js';
import { createDispatcherEnv, dispatch } from './dispatcher.js';
import { ensureGlobalLayout, readData, TST } from './state.js';
import { createSession, sessionExists, sessionPathsFor } from './session.js';
import { fillTemplate, wordingString } from './wording.js';
import { countChars, normalizeNewlines } from './text.js';
import { readNoteText } from './note.js';
import * as checkLayer from './check.js';
import * as mergeLayer from './merge.js';
import * as archiveLayer from './archive.js';
import * as recordLayer from './record.js';
import * as resetLayer from './reset.js';
import * as hitlCheckLayer from './hitl_check.js';
import * as hitlArchiveLayer from './hitl_archive.js';
import { resume } from './resume.js';
import { registerUiRoutes } from './ui-routes.js';
export const name = 'dsh-lpms';
export const inject = ['tools', 'systemPrompt', 'commands'];
const asText = (_args, value) => [{ type: 'text', text: String(value) }];
function errorText(error) {
    return error instanceof Error ? error.message : String(error);
}
export function apply(ctx) {
    const loaded = loadConfigSync();
    const wording = loaded.config.wording;
    const w = (key, fallback = '') => wordingString(wording, key, fallback);
    const message = (code) => w(`messages.${code}`, code);
    const layers = {
        async run(layer, env) {
            switch (layer) {
                case 'check':
                    return checkLayer.run(env);
                case 'merge':
                    return mergeLayer.run(env);
                case 'archive':
                    return archiveLayer.run(env);
                case 'record':
                    return recordLayer.run(env);
                case 'reset':
                    return resetLayer.run(env);
                case 'hitl_check':
                    return hitlCheckLayer.run(env);
                case 'hitl_archive':
                    return hitlArchiveLayer.run(env);
            }
        }
    };
    const runtime = { loaded, layers };
    const globalReady = ensureGlobalLayout(loaded.paths);
    void globalReady.catch((error) => {
        ctx.logger?.warn?.('dsh-lpms: global layout init failed: ' + errorText(error));
    });
    const sessionOf = (agent) => {
        try {
            return { ok: true, sessionID: validateSessionID(agent?.id) };
        }
        catch {
            return { ok: false, text: message('invalid_session') };
        }
    };
    const renderResult = (result) => {
        if (!result.ok)
            return message(result.reason ?? 'invalid_state');
        return result.waiting === true ? message('waiting_hitl') : message('done');
    };
    ctx.tools.register({
        name: 'note_view',
        description: w('tools.note_view', 'note_view'),
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        output: { schema: { type: 'string' }, render: asText },
        async execute(_args, exec) {
            const sid = sessionOf(exec?.agent);
            if (!sid.ok)
                return sid.text;
            try {
                await globalReady;
                const session = sessionPathsFor(loaded, sid.sessionID);
                const raw = await readNoteText(session);
                if (raw === null)
                    return message('note_missing');
                const template = w('noteView.template', '{text}');
                return fillTemplate(template, {
                    used: countChars(raw),
                    max: loaded.config.maxChars,
                    text: normalizeNewlines(raw).trimEnd()
                });
            }
            catch (error) {
                return errorText(error);
            }
        }
    });
    ctx.tools.register({
        name: 'note_submit',
        description: w('tools.note_submit', DEFAULT_NOTE_SUBMIT_PROMPT),
        parameters: {
            type: 'object',
            properties: {
                text: { type: 'string', description: w('toolParams.note_submit.text', DEFAULT_NOTE_SUBMIT_PARAM) }
            },
            required: ['text'],
            additionalProperties: false
        },
        output: { schema: { type: 'string' }, render: asText },
        async execute(args, exec) {
            const sid = sessionOf(exec?.agent);
            if (!sid.ok)
                return sid.text;
            const raw = args?.text;
            if (typeof raw !== 'string')
                return message('missing_preview');
            try {
                await globalReady;
                // note_submit automatically performs /lpms-new for the calling session.
                await createSession(loaded, sid.sessionID);
                const result = await dispatch({ invocation: 'note_submit', sessionID: sid.sessionID, previewText: raw }, runtime);
                return renderResult(result);
            }
            catch (error) {
                return errorText(error);
            }
        }
    });
    ctx.tools.register({
        name: 'note_human_submit',
        description: w('tools.note_human_submit', 'note_human_submit'),
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        output: { schema: { type: 'string' }, render: asText },
        async execute(_args, exec) {
            const sid = sessionOf(exec?.agent);
            if (!sid.ok)
                return sid.text;
            try {
                await globalReady;
                const session = sessionPathsFor(loaded, sid.sessionID);
                if (!(await sessionExists(session)))
                    return message('not_waiting_for_hitl');
                const result = await dispatch({ invocation: 'note_human_submit', sessionID: sid.sessionID }, runtime);
                return renderResult(result);
            }
            catch (error) {
                return errorText(error);
            }
        }
    });
    ctx.commands.register({
        name: 'lpms-new',
        description: w('commands.lpms_new', 'lpms-new'),
        async handler(invocation) {
            const sid = sessionOf(invocation?.agent);
            if (!sid.ok)
                return { kind: 'error', text: sid.text };
            try {
                await globalReady;
                await createSession(loaded, sid.sessionID);
                return { kind: 'success', text: message('session_created') };
            }
            catch (error) {
                return { kind: 'error', text: errorText(error) };
            }
        }
    });
    ctx.commands.register({
        name: 'lpms-resume',
        description: w('commands.lpms_resume', 'lpms-resume'),
        async handler(invocation) {
            const sid = sessionOf(invocation?.agent);
            if (!sid.ok)
                return { kind: 'error', text: sid.text };
            try {
                await globalReady;
                const session = sessionPathsFor(loaded, sid.sessionID);
                if (!(await sessionExists(session)))
                    return { kind: 'success', text: message('done') };
                if ((await readData(session)).TSt === TST.Idle)
                    return { kind: 'success', text: message('done') };
                const env = createDispatcherEnv(loaded, sid.sessionID, layers);
                await resume(env);
                return { kind: 'success', text: message('done') };
            }
            catch (error) {
                return { kind: 'error', text: errorText(error) };
            }
        }
    });
    const noteCache = new Map();
    const memorySection = (context) => {
        try {
            const sessionID = validateSessionID(context?.agent?.id);
            const session = sessionPathsFor(loaded, sessionID);
            const stat = statSync(session.note);
            const cached = noteCache.get(session.note);
            let raw;
            if (cached !== undefined && cached.mtimeMs === stat.mtimeMs) {
                raw = cached.raw;
            }
            else {
                raw = readFileSync(session.note, { encoding: 'utf-8' });
                noteCache.set(session.note, { mtimeMs: stat.mtimeMs, raw });
            }
            // The template is read on every assembly so a config change takes effect without a restart.
            return fillTemplate(loaded.config.injectionPrompt, { text: normalizeNewlines(raw).trimEnd() });
        }
        catch {
            return '';
        }
    };
    ctx.systemPrompt.section({
        name: 'dsh-lpms:core-memory',
        order: 880,
        interpolate: false,
        text: (context) => memorySection(context)
    });
    ctx.logger?.info?.(`dsh-lpms: ready (root=${loaded.root})`);
    // Browser-facing endpoints for the right-sidebar page (only when a WebServer exists).
    const webServer = typeof ctx.get === 'function' ? ctx.get('webServer') : undefined;
    const scheduleService = typeof ctx.get === 'function' ? ctx.get('schedule') : undefined;
    if (webServer !== undefined &&
        webServer !== null &&
        typeof webServer.register === 'function') {
        try {
            const disposeRoutes = registerUiRoutes(webServer, {
                loaded,
                layers,
                ...(scheduleService !== undefined && scheduleService !== null
                    ? { schedule: scheduleService }
                    : {})
            });
            if (typeof ctx.effect === 'function') {
                ctx.effect(() => disposeRoutes, 'dsh-lpms: ui routes');
            }
        }
        catch (error) {
            ctx.logger?.warn?.('dsh-lpms: UI routes failed: ' + errorText(error));
        }
    }
}
export default { name, inject, apply };
