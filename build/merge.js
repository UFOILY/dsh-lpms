/**
 * Merge Layer (TSt = 2).
 *
 * Re-reads Note.txt, compares its sha256 with the hash stored by the Check Layer:
 *   - mismatch → Note.txt untouched, hitlReason = "hash_mismatch", TSt = 100
 *   - a submission containing any 覆盖 block → Note.txt untouched,
 *     hitlReason = "overwrite", TSt = 100
 *   - otherwise applies the planned modification (same planMerge rules as Check),
 *     writes Note.txt atomically and moves to TSt = 3.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { parseSubmission } from './dsl.js';
import { docCharCount, parseNote, serializeNote } from './note.js';
import { planMerge } from './plan.js';
import { readData, TST, updateData, writeAtomic } from './state.js';
function sha256(text) {
    return createHash('sha256').update(text, 'utf8').digest('hex');
}
export async function run(env) {
    const data = await readData(env.paths);
    const rawNote = await readFile(env.paths.note, { encoding: 'utf-8' });
    if (data.hash === '' || data.hash !== sha256(rawNote)) {
        await updateData(env.paths, { TSt: TST.WaitingHITL, hitlReason: 'hash_mismatch' });
        await env.dispatch('Mission');
        return;
    }
    const previewText = await readFile(env.paths.preview, { encoding: 'utf-8' });
    const parsed = parseSubmission(previewText);
    if (!parsed.ok)
        throw new Error(`Merge 层无法解析 Note_Preview.txt：${parsed.failure.message}`);
    const doc = parseNote(rawNote);
    const plan = planMerge(doc, parsed.blocks, env.config.threshold);
    if (!plan.ok)
        throw new Error(`Merge 层规划失败：${plan.errors.join('；')}`);
    if (plan.hasOverwrite) {
        await updateData(env.paths, { TSt: TST.WaitingHITL, hitlReason: 'overwrite' });
        await env.dispatch('Mission');
        return;
    }
    const total = docCharCount(plan.merged);
    if (total > env.config.maxChars) {
        throw new Error(`Merge 层拒绝写入：合并后 ${total} 字，超过上限 ${env.config.maxChars} 字。`);
    }
    await writeAtomic(env.paths.note, serializeNote(plan.merged));
    await updateData(env.paths, { TSt: TST.MergeDone });
    await env.dispatch('Mission');
}
