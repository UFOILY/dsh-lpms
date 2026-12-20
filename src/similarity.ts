/**
 * Normalized fuzzy similarity (carried over from the previous implementation).
 *
 * Compare normalization: NFKC, case-fold, strip whitespace and punctuation.
 * Score = max(Levenshtein, Dice on character bigrams), threshold from configuration.
 */
import { CmpStr } from 'cmpstr'

interface MetricRun {
  test(sources: readonly string[], target: string): { match?: unknown }
}

const levenshtein = CmpStr.create().setMetric('levenshtein') as unknown as MetricRun
const dice = CmpStr.create().setMetric('dice') as unknown as MetricRun

export function normalizeForCompare(input: string): string {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
}

function pick(run: MetricRun, source: string, target: string): number {
  const value = Number(run.test([source], target).match)
  return Number.isFinite(value) ? value : 0
}

export function similarity(a: string, b: string): number {
  if (a === b) return 1
  if (a === '' || b === '') return 0
  const left = normalizeForCompare(a)
  const right = normalizeForCompare(b)
  if (left === '' || right === '') return 0
  if (left === right) return 1
  return Math.max(pick(levenshtein, left, right), pick(dice, left, right))
}

export interface MatchScan {
  /** Candidate indexes whose score reaches the threshold (ascending). */
  readonly hits: number[]
  /** Highest-scoring candidate, for diagnostics. */
  readonly best: { index: number; score: number } | undefined
}

export function scan(candidates: readonly string[], target: string, threshold: number): MatchScan {
  const hits: number[] = []
  let best: { index: number; score: number } | undefined
  candidates.forEach((candidate, index) => {
    const score = similarity(candidate, target)
    if (score >= threshold) hits.push(index)
    if (best === undefined || score > best.score) best = { index, score }
  })
  return { hits, best }
}

export function percent(score: number): string {
  return (score * 100).toFixed(1) + '%'
}
