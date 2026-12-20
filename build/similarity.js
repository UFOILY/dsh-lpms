/**
 * Normalized fuzzy similarity (carried over from the previous implementation).
 *
 * Compare normalization: NFKC, case-fold, strip whitespace and punctuation.
 * Score = max(Levenshtein, Dice on character bigrams), threshold from configuration.
 */
import { CmpStr } from 'cmpstr';
const levenshtein = CmpStr.create().setMetric('levenshtein');
const dice = CmpStr.create().setMetric('dice');
export function normalizeForCompare(input) {
    return input
        .normalize('NFKC')
        .toLowerCase()
        .replace(/[\s\p{P}\p{S}]+/gu, '');
}
function pick(run, source, target) {
    const value = Number(run.test([source], target).match);
    return Number.isFinite(value) ? value : 0;
}
export function similarity(a, b) {
    if (a === b)
        return 1;
    if (a === '' || b === '')
        return 0;
    const left = normalizeForCompare(a);
    const right = normalizeForCompare(b);
    if (left === '' || right === '')
        return 0;
    if (left === right)
        return 1;
    return Math.max(pick(levenshtein, left, right), pick(dice, left, right));
}
export function scan(candidates, target, threshold) {
    const hits = [];
    let best;
    candidates.forEach((candidate, index) => {
        const score = similarity(candidate, target);
        if (score >= threshold)
            hits.push(index);
        if (best === undefined || score > best.score)
            best = { index, score };
    });
    return { hits, best };
}
export function percent(score) {
    return (score * 100).toFixed(1) + '%';
}
