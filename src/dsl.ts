/**
 * DSL parser for Temporary/Note_Preview.txt.
 *
 * Each block (in fixed order):
 *   #!!!<section name>            (ignored for 增分区)
 *   @///<type>                    增加 | 重写 | 覆盖 | 增分区 (+ legacy aliases)
 *   &\\\<existing memory>         rewrite only
 *   <---Reason:<reason>
 *   $???<content>                 the new memory; for 增分区 the new section name
 *
 * Tolerances carried over from the previous implementation: markdown code
 * fences are stripped, blank lines and text before the first block are ignored,
 * section names / type names are normalized. 增分区 may have an empty `#!!!`.
 */
import { normalizeNewlines, normalizeSectionName } from './text.js'

export type BlockType = '增加' | '重写' | '覆盖' | '增分区'

export interface DslBlock {
  readonly index: number
  readonly rawSection: string
  /** Normalized section name (unused by 增分区). */
  readonly section: string
  readonly type: BlockType
  /** Original memory text for 重写; empty otherwise. */
  readonly old: string
  readonly reason: string
  readonly content: string
}

export interface ParseFailure {
  readonly message: string
}

export type ParseResult =
  | { readonly ok: true; readonly blocks: DslBlock[] }
  | { readonly ok: false; readonly failure: ParseFailure }

const RE_SECTION = /^#!!!\s*(.*)$/
const RE_TYPE = /^@\/\/\/\s*(.*)$/
const RE_OLD = /^&\\{1,4}\s*(.*)$/
const RE_REASON = /^<---\s*Reason\s*[:：]?\s*(.*)$/i
const RE_CONTENT = /^\$\?\?\?\s*(.*)$/

interface Draft {
  rawSection: string
  rawType: string
  old: string
  reason: string
  content: string
}

function stripFences(text: string): string {
  return text
    .split('\n')
    .filter((line) => !/^\s*```/.test(line))
    .join('\n')
}

function mapType(raw: string): BlockType | null {
  const compact = raw.replace(/[\s「」【】()（）]/g, '').replace(/(记忆|特定|全部|整个|所有|一条|该条)/g, '')
  if (compact === '增加' || compact === '新增' || compact === '追加' || compact === '添加') return '增加'
  if (compact === '重写' || compact === '替换' || compact === '修改' || compact === '改写') return '重写'
  if (compact === '覆盖' || compact === '清空' || compact === '重置') return '覆盖'
  if (compact === '增分区' || compact === '新增分区' || compact === '创建分区') return '增分区'
  return null
}

export function parseSubmission(raw: string): ParseResult {
  const text = stripFences(normalizeNewlines(raw)).trim()
  if (text === '') return { ok: false, failure: { message: '提交内容为空。' } }

  const drafts: Draft[] = []
  let current: Draft | null = null
  let field: 'reason' | 'content' | null = null

  const flush = (): void => {
    if (current !== null) drafts.push(current)
    current = null
    field = null
  }

  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed === '') continue

    const section = RE_SECTION.exec(trimmed)
    if (section) {
      flush()
      current = { rawSection: section[1] ?? '', rawType: '', old: '', reason: '', content: '' }
      continue
    }
    if (current === null) continue

    const type = RE_TYPE.exec(trimmed)
    if (type) {
      current.rawType = type[1] ?? ''
      field = null
      continue
    }
    const old = RE_OLD.exec(trimmed)
    if (old) {
      current.old = (old[1] ?? '').trim()
      field = null
      continue
    }
    const reason = RE_REASON.exec(trimmed)
    if (reason) {
      current.reason = (reason[1] ?? '').trim()
      field = 'reason'
      continue
    }
    const content = RE_CONTENT.exec(trimmed)
    if (content) {
      current.content = (content[1] ?? '').trim()
      field = 'content'
      continue
    }
    if (field === 'reason') current.reason = (current.reason + '\n' + trimmed).trim()
    else if (field === 'content') current.content = (current.content + '\n' + trimmed).trim()
  }
  flush()

  if (drafts.length === 0) {
    return { ok: false, failure: { message: '没有找到任何 `#!!!` 分区标记，无法解析。' } }
  }

  const blocks: DslBlock[] = []
  for (let i = 0; i < drafts.length; i += 1) {
    const draft = drafts[i] as Draft
    const index = i + 1
    const section = normalizeSectionName(draft.rawSection)
    const type = mapType(draft.rawType)
    if (type === null) {
      return {
        ok: false,
        failure: {
          message:
            `第 ${index} 块的 \`@///\` 类型无法识别（读到「${draft.rawType || '空'}」）。` +
            '只能是：增加 / 重写 / 覆盖 / 增分区。'
        }
      }
    }
    if (type !== '增分区' && section === '') {
      return { ok: false, failure: { message: `第 ${index} 块的 \`#!!!\` 后面没有分区名。` } }
    }
    if (draft.content.trim() === '') {
      return { ok: false, failure: { message: `第 ${index} 块的 \`$???\` 后面没有内容。` } }
    }
    if (type === '重写' && draft.old.trim() === '') {
      return {
        ok: false,
        failure: {
          message: `第 ${index} 块是「重写」，但 \`&\\\\\\\` 后面没有原记忆。请从 Note.txt 原文复制要替换的那一行。`
        }
      }
    }
    blocks.push({
      index,
      rawSection: draft.rawSection,
      section,
      type,
      old: (draft.old ?? '').replace(/\s*\n\s*/g, ' ').trim(),
      reason: draft.reason.trim(),
      content: draft.content
    })
  }
  return { ok: true, blocks }
}
