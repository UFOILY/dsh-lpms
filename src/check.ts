/**
 * Check Layer (TSt = 1).
 *
 * Reads Note_Preview.txt, validates the DSL / section rules / capacity / Note.txt
 * format, computes the Note.txt hash and moves the transaction to TSt = 2.
 * It never writes Note.txt.
 *
 * On validation failure: increments Temporary/Data.json#retry, moves back to
 * TSt = 0 (or to TSt = 100 with hitlReason "retry_limit" once the limit is
 * reached), calls the Dispatcher through Mission and throws CheckRejectedError
 * whose message carries the diagnostics for the model.
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { DispatcherEnv } from './dispatcher.js'
import { parseSubmission } from './dsl.js'
import { NoteFormatError, docCharCount, parseNote } from './note.js'
import type { NoteDoc } from './note.js'
import { planMerge } from './plan.js'
import { readData, TST, updateData } from './state.js'
import { fillTemplate, wordingString } from './wording.js'

export class CheckRejectedError extends Error {
  readonly details: readonly string[]
  constructor(message: string, details: readonly string[]) {
    super(message)
    this.name = 'CheckRejectedError'
    this.details = details
  }
}

async function readOrNull(file: string): Promise<string | null> {
  try {
    return await readFile(file, { encoding: 'utf-8' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

function sha256(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

/** Count this failure, move to Idle or HITL, then throw the model-facing rejection. */
async function reject(env: DispatcherEnv, details: string[]): Promise<never> {
  const data = await readData(env.paths)
  const retry = data.retry + 1
  const limit = env.config.retryLimit
  const exceeded = retry >= limit

  if (exceeded) {
    await updateData(env.paths, { TSt: TST.WaitingHITL, retry, hitlReason: 'retry_limit' })
    await env.dispatch('Mission')
  } else {
    await updateData(env.paths, { TSt: TST.Idle, retry })
    await env.dispatch('Mission')
  }

  const lines: string[] = []
  const wrapper = wordingString(env.config.wording, 'messages.check_failed', '')
  if (wrapper !== '') lines.push(fillTemplate(wrapper, { retry, limit }))
  if (exceeded) {
    const tooMuch = wordingString(env.config.wording, 'messages.try_too_much', '')
    if (tooMuch !== '') lines.push(tooMuch)
  }
  for (const detail of details) lines.push('- ' + detail)
  throw new CheckRejectedError(lines.join('\n'), details)
}

export async function run(env: DispatcherEnv): Promise<void> {
  const previewText = await readOrNull(env.paths.preview)
  if (previewText === null || previewText.trim() === '') {
    return reject(env, ['Note_Preview.txt 不存在或为空。'])
  }

  const rawNote = await readOrNull(env.paths.note)
  if (rawNote === null) return reject(env, ['Note.txt 不存在。'])

  let doc: NoteDoc
  try {
    doc = parseNote(rawNote)
  } catch (error) {
    if (error instanceof NoteFormatError) return reject(env, [`Note.txt 格式不合法：${error.message}`])
    throw error
  }

  const parsed = parseSubmission(previewText)
  if (!parsed.ok) return reject(env, [parsed.failure.message])

  const plan = planMerge(doc, parsed.blocks, env.config.threshold)
  if (!plan.ok) return reject(env, plan.errors)

  const total = docCharCount(plan.merged)
  if (total > env.config.maxChars) {
    return reject(env, [
      `合并后共 ${total} 字，超过上限 ${env.config.maxChars} 字（当前 ${docCharCount(doc)} 字）。`
    ])
  }

  const hash = sha256(rawNote)
  await updateData(env.paths, { TSt: TST.CheckDone, hash })
  await env.dispatch('Mission')
}
