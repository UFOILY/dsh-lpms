/**
 * HITL Check Layer (TSt = 100, invoked by note_human_submit).
 *
 * It only checks whether Note.txt satisfies the required memory format — the
 * same NoteFormatError rules the normal Check Layer applies. It does not repeat
 * the normal DSL validation or any memory modification analysis.
 *
 * Validation failure: restore Note.txt from the latest HITL backup, keep
 * TSt = 100 and return to the waiting state (call the Dispatcher with Mission).
 * Validation success: TSt = 101, then Mission (→ HITL Archive Layer).
 */
import { readFile } from 'node:fs/promises';
import { latestHitlBackup } from './hitl.js';
import { NoteFormatError, parseNote } from './note.js';
import { TST, updateData, writeAtomic } from './state.js';
import { wordingString } from './wording.js';
export class HitlCheckRejectedError extends Error {
    details;
    constructor(message, details) {
        super(message);
        this.name = 'HitlCheckRejectedError';
        this.details = details;
    }
}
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
export async function run(env) {
    const noteText = await readOrNull(env.paths.note);
    let problem = null;
    if (noteText === null) {
        problem = 'Note.txt 不存在。';
    }
    else {
        try {
            parseNote(noteText);
        }
        catch (error) {
            if (error instanceof NoteFormatError)
                problem = `Note.txt 格式不合法：${error.message}`;
            else
                throw error;
        }
    }
    if (problem === null) {
        await updateData(env.paths, { TSt: TST.HITLValidated });
        await env.dispatch('Mission');
        return;
    }
    // Restore Note.txt from the latest permanent HITL backup, stay at TSt = 100.
    const backup = await latestHitlBackup(env.paths.hitlBackupDir);
    let restored = false;
    if (backup !== null) {
        const backupText = await readFile(backup, { encoding: 'utf-8' });
        await writeAtomic(env.paths.note, backupText);
        restored = true;
    }
    await updateData(env.paths, { TSt: TST.WaitingHITL });
    await env.dispatch('Mission');
    const detail = problem + (restored ? '（已从 HITL 备份恢复 Note.txt）' : '（找不到 HITL 备份，未能恢复 Note.txt）');
    const wrapper = wordingString(env.config.wording, 'messages.hitl_check_failed', '');
    const message = wrapper === '' ? '- ' + detail : wrapper + '\n- ' + detail;
    throw new HitlCheckRejectedError(message, [detail]);
}
