/**
 * Pure merge planning: validate a parsed preview against a NoteDoc and compute the
 * merged document in memory. Shared by the Check Layer (validation + capacity) and
 * the Merge Layer (the actual write).
 *
 * Block rules:
 *   增加    : target section must exist; append `- <content>` at the end.
 *   重写    : target section must exist; the `old` text must match exactly one line
 *             at >= threshold; replace that line.
 *   覆盖    : target section must exist; replaces the section's whole content
 *             (handled later by Merge → HITL; still counted for capacity).
 *   增分区  : `$???` is the new section name; appended at the end; no `&\`.
 * Multiple blocks are all-or-nothing.
 */
import type { DslBlock } from './dsl.js'
import { findSectionIndex, memoryTexts } from './note.js'
import type { NoteDoc } from './note.js'
import { percent, scan } from './similarity.js'
import { normalizeSectionName, toSingleLine } from './text.js'

export type PlanResult =
  | {
      readonly ok: true
      readonly merged: NoteDoc
      readonly summary: string[]
      readonly hasOverwrite: boolean
    }
  | { readonly ok: false; readonly errors: string[] }

export function planMerge(doc: NoteDoc, blocks: readonly DslBlock[], threshold: number): PlanResult {
  const merged: NoteDoc = {
    sections: doc.sections.map((section) => ({ name: section.name, lines: [...section.lines] }))
  }
  const errors: string[] = []
  const summary: string[] = []
  const claimed = new Set<string>()
  let hasOverwrite = false

  for (const block of blocks) {
    const n = block.index
    if (block.type === '增分区') {
      if (block.old !== '') {
        errors.push(`第 ${n} 块：「增分区」不接受 \`&\\\\\\\` 原记忆。`)
        continue
      }
      const name = normalizeSectionName(block.content)
      if (name === '') {
        errors.push(`第 ${n} 块：「增分区」的 \`$???\` 里缺少新分区名。`)
        continue
      }
      if (merged.sections.some((section) => section.name === name)) {
        errors.push(`第 ${n} 块：分区「${name}」已存在，不能重复新增。`)
        continue
      }
      merged.sections.push({ name, lines: [] })
      summary.push(`新建分区「${name}」`)
      continue
    }

    const targetIndex = findSectionIndex(merged, block.section)
    if (targetIndex < 0) {
      const existing = merged.sections.map((section) => section.name).join(' / ')
      errors.push(
        `第 ${n} 块：分区「${block.section}」不存在（现有分区：${existing === '' ? '无' : existing}）。` +
          '新建分区请用「增分区」。'
      )
      continue
    }
    const section = merged.sections[targetIndex]
    if (section === undefined) continue

    if (block.type === '增加') {
      section.lines.push('- ' + toSingleLine(block.content))
      summary.push(`「${section.name}」新增 1 条`)
      continue
    }

    if (block.type === '覆盖') {
      section.lines = ['- ' + toSingleLine(block.content)]
      hasOverwrite = true
      summary.push(`「${section.name}」覆盖（待人工确认）`)
      continue
    }

    // 重写
    const texts = memoryTexts(section)
    const oldText = toSingleLine(block.old)
    const match = scan(texts, oldText, threshold)
    if (match.hits.length === 0) {
      const best = match.best
      const hint =
        best === undefined
          ? '该分区目前没有记忆条目。'
          : `最相似的一条（${percent(best.score)}）是：${texts[best.index] ?? ''}`
      errors.push(
        `第 ${n} 块：「${section.name}」里没有与原记忆达到 ${percent(threshold)} 匹配的条目。${hint}`
      )
      continue
    }
    if (match.hits.length > 1) {
      errors.push(
        `第 ${n} 块：「${section.name}」里同时匹配到 ${match.hits.length} 条（相似度均 ≥ ${percent(threshold)}），` +
          '无法判断要替换哪一条。'
      )
      continue
    }
    const lineIndex = match.hits[0] as number
    const key = `${section.name}#${lineIndex}`
    if (claimed.has(key)) {
      errors.push(`第 ${n} 块：与之前的块指向「${section.name}」的同一行，不能重复重写。`)
      continue
    }
    claimed.add(key)
    section.lines[lineIndex] = '- ' + toSingleLine(block.content)
    summary.push(`「${section.name}」重写 1 条（匹配 ${percent(match.best?.score ?? 1)}）`)
  }

  if (errors.length > 0) return { ok: false, errors }
  return { ok: true, merged, summary, hasOverwrite }
}
