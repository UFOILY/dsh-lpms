/**
 * Persistent transaction state: `Sessions/<sessionID>/Temporary/Data.json`.
 *
 * Required fields: `TSt`, `hash`, `retry`. Additional intermediate fields may
 * be added later; this module preserves unknown fields instead of dropping them.
 * `Config/Init_Data.json` (global) is the template used by the Reset Layer.
 */
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { GlobalPaths, SessionPaths } from './config.js'

/** Transaction state values (TaskState). */
export const TST = {
  Idle: 0,
  PreviewSubmitted: 1,
  CheckDone: 2,
  MergeDone: 3,
  ArchiveDone: 4,
  RecordDone: 5,
  WaitingHITL: 100,
  HITLValidated: 101,
  HITLArchived: 102
} as const

export type TStValue = (typeof TST)[keyof typeof TST]

export interface TransactionData {
  TSt: number
  hash: string
  retry: number
  [key: string]: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Validate the required fields of a Data.json payload. */
export function assertTransactionData(value: unknown, where: string): TransactionData {
  if (!isRecord(value)) throw new Error(`${where}: 顶层必须是 JSON 对象`)
  if (typeof value.TSt !== 'number' || !Number.isInteger(value.TSt)) {
    throw new Error(`${where}: TSt 必须是整数`)
  }
  if (typeof value.hash !== 'string') throw new Error(`${where}: hash 必须是字符串`)
  if (typeof value.retry !== 'number' || !Number.isInteger(value.retry) || value.retry < 0) {
    throw new Error(`${where}: retry 必须是非负整数`)
  }
  return value as TransactionData
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file)
    return true
  } catch {
    return false
  }
}

async function ensureEmptyFile(file: string): Promise<void> {
  try {
    await writeFile(file, '', { encoding: 'utf-8', flag: 'wx' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
}

/** Atomic replace: write a temp sibling, then rename. */
export async function writeAtomic(file: string, text: string): Promise<void> {
  const temp = `${file}.tmp-${process.pid}-${Date.now()}`
  await writeFile(temp, text, { encoding: 'utf-8' })
  await rename(temp, file)
}

export function serializeData(data: TransactionData): string {
  return JSON.stringify(data, null, 2) + '\n'
}

/** Create the global directories and an empty Log.txt if they are missing. */
export async function ensureGlobalLayout(global: GlobalPaths): Promise<void> {
  const dirs = new Set([
    dirname(global.log),
    dirname(global.config),
    dirname(global.initData),
    global.sessionsDir
  ])
  for (const dir of dirs) await mkdir(dir, { recursive: true })
  await ensureEmptyFile(global.log)
}

/**
 * Create this session's folder skeleton (the `/lpms-new` operation):
 * empty Notes/Note.txt, Temporary/Note_Preview.txt, Temporary/Note_WaitingHITL.txt,
 * and Temporary/Data.json initialized from Config/Init_Data.json.
 * Never overwrites an existing file.
 */
export async function ensureSessionLayout(session: SessionPaths, initDataFile: string): Promise<void> {
  const dirs = new Set([
    dirname(session.note),
    dirname(session.preview),
    dirname(session.data),
    dirname(session.waitingHitl),
    session.historicalDir,
    session.hitlBackupDir
  ])
  for (const dir of dirs) await mkdir(dir, { recursive: true })
  await ensureEmptyFile(session.note)
  await ensureEmptyFile(session.preview)
  await ensureEmptyFile(session.waitingHitl)
  if (!(await exists(session.data))) await resetData(session, initDataFile)
}

export async function readData(session: SessionPaths): Promise<TransactionData> {
  const text = await readFile(session.data, { encoding: 'utf-8' })
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    throw new Error(`${session.data} 不是合法的 JSON：${(error as Error).message}`)
  }
  return assertTransactionData(parsed, session.data)
}

export async function writeData(session: SessionPaths, data: TransactionData): Promise<void> {
  await writeAtomic(session.data, serializeData(data))
}

/** Read-modify-write for the fields one script is responsible for. */
export async function updateData(
  session: SessionPaths,
  patch: Readonly<Partial<TransactionData>>
): Promise<TransactionData> {
  const current = await readData(session)
  const next: TransactionData = { ...current, ...patch }
  await writeData(session, next)
  return next
}

/** Copy Config/Init_Data.json over this session's Temporary/Data.json (whole-file replace). */
export async function resetData(session: SessionPaths, initDataFile: string): Promise<TransactionData> {
  const templateText = await readFile(initDataFile, { encoding: 'utf-8' })
  let parsed: unknown
  try {
    parsed = JSON.parse(templateText)
  } catch (error) {
    throw new Error(`${initDataFile} 不是合法的 JSON：${(error as Error).message}`)
  }
  assertTransactionData(parsed, initDataFile)
  await writeAtomic(session.data, templateText)
  return parsed as TransactionData
}

/** Write this session's Temporary/Note_Preview.txt (created when absent, as note_submit promises). */
export async function writePreview(session: SessionPaths, text: string): Promise<void> {
  await writeAtomic(session.preview, text)
}
