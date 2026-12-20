/**
 * LPMS configuration and path resolution.
 *
 * Runtime root R: environment variable `LPMS_HOME`, otherwise `os.homedir()/LPMS`.
 *
 * Global files live under R (Log.txt, Config/*). Per-session files live under
 * R/Sessions/<sessionID>/ (Notes, Temporary, Note_Historical_Changes).
 *
 * `Config/custom_config.json` may override relative paths:
 *   - global keys (log, initData, sessionsDir): relative to R
 *   - session keys (note, preview, waitingHitl, data, historicalDir, hitlBackupDir):
 *     relative to the session folder
 *   `config` is fixed and cannot be overridden.
 */
import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, resolve, sep } from 'node:path'

export const DEFAULT_MAX_CHARS = 1500
export const DEFAULT_RETRY_LIMIT = 3
export const DEFAULT_THRESHOLD = 0.95

export const DEFAULT_INJECTION_PROMPT = [
  '【LPMS 核心记忆】',
  '下面是你在这个会话中的核心长期记忆（Note.txt）。请把它当作可靠的事实与约定来源，回答与行动时保持与之一致。',
  '- 这份记忆是只读的；修改只能通过 note_submit 工具提交，并以工具返回的结果为准（提交不等于已生效）。',
  '- 如果工具返回错误或要求等待人工处理（TSt=100），立即停止操作并按工具说明处理：把报错反馈给用户，结束本轮回复。',
  '- 需要查看完整记忆或字数占用时调用 note_view；修改格式与规则见 note_submit 的说明。',
  '{text}',
  '【LPMS 核心记忆结束】'
].join('\n')

/** Model-facing DSL rules; registered as the `note_submit` tool description at startup. */
export const DEFAULT_NOTE_SUBMIT_PROMPT = [
  '用 note_submit 提交核心记忆（Note.txt）的修改请求。这是修改 Note.txt 的唯一方式；只在回复里写出 DSL 不会生效。',
  '',
  '先调用 note_view 读取当前 Note.txt 和字数占用（used / max）。一次请求可以包含多个块；所有块要么全部生效，要么全部失败。',
  '',
  '块格式（字段顺序固定）：',
  '',
  '#!!!分区名',
  '@///类型',
  '&\\\\\\原记忆',
  '<---Reason:修改理由',
  '$???内容',
  '',
  '- #!!!：已有分区的名称，写名称本身（不带 #### 和结尾冒号）。「增分区」不看这一行，可以留空。',
  '- @/// 类型：只能是 增加 / 重写 / 覆盖 / 增分区。',
  '- &\\\\\\：只用于「重写」；把 Note.txt 里要替换的那一行原样复制到这里。',
  '- <---Reason:：一句修改理由，会随请求归档、供人工复盘（建议填写）。',
  '- $???：新记忆的正文（一行、不要带 "- " 前缀，系统会自动加）；「增分区」时写新的分区名。',
  '',
  '四种类型：',
  '- 增加：向已有分区末尾追加一条新记忆。目标分区必须已经存在。',
  '- 重写：把分区中与 &\\\\\\ 匹配的那一条替换为 $???。必须恰好匹配到一条；目标分区必须已经存在。',
  '- 覆盖：替换整个分区的全部内容（该分区最后只剩这一条）。不会自动生效，会转交人工确认；非必要不要用。',
  '- 增分区：在最后新建一个空分区，名字取 $???（不得已存在）。同一请求里，写在它之后的「增加」可以往新分区写内容。',
  '',
  '限制：',
  '- 合并后整份 Note.txt（包括 #### 标题）去掉空白后的字符数不得超过 maxChars（默认 1500；以 note_view 返回的 used / max 为准），增分区、覆盖也计入。',
  '- 「重写」匹配不到或匹配到多条、两个块指向同一行，都会被拒绝。',
  '- 没有要改的内容时不要调用；已有事务进行中或等待人工处理（TSt=100）时也不要调用。',
  '',
  '错误处理：',
  '- 返回「修改未通过 Check 层校验」时：根据诊断做最小修正，直接重新调用 note_submit；不要重复同一个错误，不要展开与修正无关的长篇推理。重试次数有限（默认 3 次）。',
  '- 返回「已达到重试上限」「等待人工处理」「TSt=100」「已有记忆事务正在进行」等结果时：立即停止。不要再调用 note_submit 或任何其它工具，不要继续推演或重试；把返回的报错信息反馈给用户，并结束本轮回复。'
].join('\n')

export const DEFAULT_NOTE_SUBMIT_PARAM = 'LPMS DSL 请求文本（可包含多个块，格式见工具说明）。'

export const DEFAULT_MEMORY_TASK_PROMPT = [
  '现在是本会话的每日记忆固化时间。',
  '',
  '请先调用 note_view 读取当前 Note.txt，再回顾最近的对话，判断是否有值得长期保留的核心信息：例如用户的核心状态或目标发生变化、新的约定或承诺、重要事件、关系或长期计划的推进，以及已有记忆已经过时、需要更新的内容。',
  '',
  '- 有需要更新的：按 note_submit 的说明提交修改（可以一次提交多个块）。',
  '- 没有需要的：不要调用 note_submit，也不要改动任何内容。',
  '- 不要凭空补写对话中没有出现的信息；注意总字数上限（note_view 返回的 used / max），优先保留最重要、最稳定的内容。',
  '- 如果 note_submit 返回错误：按工具说明处理（可重试时按诊断做最小修正后重新调用）；一旦出现「已达到重试上限」「等待人工处理」「TSt=100」，立即停止，不要再重试，把报错信息反馈给用户并结束本轮。',
  '',
  '完成后用一两句话简要说明结果（更新了什么，或无需更新），不要输出与记忆整理无关的内容。'
].join('\n')

export const DEFAULT_GLOBAL_PATHS = {
  log: 'Log.txt',
  config: 'Config/custom_config.json',
  initData: 'Config/Init_Data.json',
  sessionsDir: 'Sessions'
} as const

export const DEFAULT_SESSION_PATHS = {
  note: 'Notes/Note.txt',
  preview: 'Temporary/Note_Preview.txt',
  waitingHitl: 'Temporary/Note_WaitingHITL.txt',
  data: 'Temporary/Data.json',
  historicalDir: 'Note_Historical_Changes',
  hitlBackupDir: 'Note_Historical_Changes/HITL'
} as const

export type GlobalPathKey = keyof typeof DEFAULT_GLOBAL_PATHS
export type OverridableGlobalKey = Exclude<GlobalPathKey, 'config'>
export type SessionPathKey = keyof typeof DEFAULT_SESSION_PATHS
export type GlobalPathOverrides = Partial<Record<OverridableGlobalKey, string>>
export type SessionPathOverrides = Partial<Record<SessionPathKey, string>>

export interface GlobalPaths {
  readonly root: string
  readonly log: string
  readonly config: string
  readonly initData: string
  readonly sessionsDir: string
}

export interface SessionPaths {
  readonly sessionID: string
  readonly dir: string
  readonly note: string
  readonly preview: string
  readonly waitingHitl: string
  readonly data: string
  readonly historicalDir: string
  readonly hitlBackupDir: string
}

export interface CustomConfig {
  readonly maxChars: number
  readonly retryLimit: number
  readonly threshold: number
  /** Template used to wrap Note.txt when injected into the system prompt; must contain {text}. */
  readonly injectionPrompt: string
  /** Prompt injected into the session by LPMS scheduled memory-consolidation tasks. */
  readonly memoryTaskPrompt: string
  readonly wording: Readonly<Record<string, unknown>>
}

export interface LoadedConfig {
  readonly root: string
  /** Global paths (Log.txt, Config/*, Sessions/). */
  readonly paths: GlobalPaths
  readonly config: CustomConfig
  /** Relative overrides for session-scoped files, relative to the session folder. */
  readonly sessionOverrides: SessionPathOverrides
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

export class SessionIDError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SessionIDError'
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function resolveRoot(env: NodeJS.ProcessEnv = process.env): string {
  const configured = typeof env.LPMS_HOME === 'string' ? env.LPMS_HOME.trim() : ''
  return configured === '' ? join(homedir(), 'LPMS') : resolve(configured)
}

/**
 * Validate a sessionID. It becomes a directory name, so only a safe single-segment
 * name is accepted: starts with a letter/digit, then letters/digits/._-, no "..".
 */
export function validateSessionID(value: unknown): string {
  if (typeof value !== 'string') throw new SessionIDError('sessionID must be a string')
  const id = value
  if (id.length === 0 || id.length > 128) throw new SessionIDError('sessionID must be 1-128 characters')
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id)) throw new SessionIDError('sessionID contains illegal characters')
  if (id.includes('..') || id.endsWith('.')) throw new SessionIDError('sessionID may not contain ".."')
  return id
}

function resolveUnderRoot(base: string, relative: string, label: string): string {
  if (typeof relative !== 'string' || relative.trim() === '') {
    throw new ConfigError(`paths.${label} 必须是非空字符串`)
  }
  if (isAbsolute(relative)) {
    throw new ConfigError(`paths.${label} 必须是相对路径，不能是绝对路径`)
  }
  const root = resolve(base)
  const target = resolve(root, relative)
  const prefix = root.endsWith(sep) ? root : root + sep
  if (target !== root && !target.startsWith(prefix)) {
    throw new ConfigError(`paths.${label} 越出了根目录`)
  }
  return target
}

export function buildGlobalPaths(root: string, overrides: GlobalPathOverrides = {}): GlobalPaths {
  const pick = (key: OverridableGlobalKey): string => {
    const value = overrides[key]
    const relative = typeof value === 'string' ? value : DEFAULT_GLOBAL_PATHS[key]
    return resolveUnderRoot(root, relative, key)
  }
  return {
    root,
    log: pick('log'),
    config: resolveUnderRoot(root, DEFAULT_GLOBAL_PATHS.config, 'config'),
    initData: pick('initData'),
    sessionsDir: pick('sessionsDir')
  }
}

export function buildSessionPaths(
  global: GlobalPaths,
  sessionIDRaw: unknown,
  overrides: SessionPathOverrides = {}
): SessionPaths {
  const sessionID = validateSessionID(sessionIDRaw)
  const dir = resolveUnderRoot(global.sessionsDir, sessionID, 'sessionID')
  const pick = (key: SessionPathKey): string => {
    const value = overrides[key]
    const relative = typeof value === 'string' ? value : DEFAULT_SESSION_PATHS[key]
    return resolveUnderRoot(dir, relative, key)
  }
  return {
    sessionID,
    dir,
    note: pick('note'),
    preview: pick('preview'),
    waitingHitl: pick('waitingHitl'),
    data: pick('data'),
    historicalDir: pick('historicalDir'),
    hitlBackupDir: pick('hitlBackupDir')
  }
}

function readInteger(
  raw: Record<string, unknown>,
  key: string,
  fallback: number,
  minimum: number
): number {
  const value = raw[key]
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum) {
    throw new ConfigError(`${key} 必须是 >= ${minimum} 的整数`)
  }
  return value
}

function readThreshold(raw: Record<string, unknown>, key: string, fallback: number): number {
  const value = raw[key]
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 1) {
    throw new ConfigError(`${key} 必须是 (0, 1] 之间的数`)
  }
  return value
}

function readString(raw: Record<string, unknown>, key: string, fallback: string): string {
  const value = raw[key]
  if (value === undefined) return fallback
  if (typeof value !== 'string') throw new ConfigError(`${key} 必须是字符串`)
  return value
}

/**
 * Parse the configuration text. A missing or empty file means "all defaults";
 * a malformed file is an error and is never silently ignored.
 */
function parseConfig(text: string, configFile: string, root: string): LoadedConfig {
  let raw: Record<string, unknown> = {}
  if (text.trim() !== '') {
    let parsed: unknown
    try {
      parsed = JSON.parse(text)
    } catch (error) {
      throw new ConfigError(`${configFile} 不是合法的 JSON：${(error as Error).message}`)
    }
    if (!isRecord(parsed)) throw new ConfigError(`${configFile} 的顶层必须是 JSON 对象`)
    raw = parsed
  }

  const globalOverrides: GlobalPathOverrides = {}
  const sessionOverrides: SessionPathOverrides = {}
  if (raw.paths !== undefined) {
    if (!isRecord(raw.paths)) throw new ConfigError('paths 必须是对象')
    for (const [key, value] of Object.entries(raw.paths)) {
      if (typeof value !== 'string') throw new ConfigError(`paths.${key} 必须是字符串`)
      if (key in DEFAULT_GLOBAL_PATHS) {
        if (key !== 'config') globalOverrides[key as OverridableGlobalKey] = value
      } else if (key in DEFAULT_SESSION_PATHS) {
        sessionOverrides[key as SessionPathKey] = value
      }
    }
  }

  let wording: Readonly<Record<string, unknown>> = {}
  if (raw.wording !== undefined) {
    if (!isRecord(raw.wording)) throw new ConfigError('wording 必须是对象')
    wording = raw.wording
  }

  const injectionPrompt = readString(raw, 'injectionPrompt', DEFAULT_INJECTION_PROMPT)
  if (injectionPrompt.trim() === '' || !injectionPrompt.includes('{text}')) {
    throw new ConfigError('injectionPrompt 必须包含 {text} 占位符')
  }
  const memoryTaskPrompt = readString(raw, 'memoryTaskPrompt', DEFAULT_MEMORY_TASK_PROMPT)
  if (memoryTaskPrompt.trim() === '') {
    throw new ConfigError('memoryTaskPrompt 不能为空')
  }

  const config: CustomConfig = {
    maxChars: readInteger(raw, 'maxChars', DEFAULT_MAX_CHARS, 1),
    retryLimit: readInteger(raw, 'retryLimit', DEFAULT_RETRY_LIMIT, 0),
    threshold: readThreshold(raw, 'threshold', DEFAULT_THRESHOLD),
    injectionPrompt,
    memoryTaskPrompt,
    wording
  }

  return {
    root,
    paths: buildGlobalPaths(root, globalOverrides),
    config,
    sessionOverrides
  }
}

export async function loadConfig(env: NodeJS.ProcessEnv = process.env): Promise<LoadedConfig> {
  const root = resolveRoot(env)
  const base = buildGlobalPaths(root)
  let text = ''
  try {
    text = await readFile(base.config, { encoding: 'utf-8' })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') throw error
  }
  return parseConfig(text, base.config, root)
}

/** Synchronous variant for plugin startup (tool descriptions are fixed at registration). */
export function loadConfigSync(env: NodeJS.ProcessEnv = process.env): LoadedConfig {
  const root = resolveRoot(env)
  const base = buildGlobalPaths(root)
  let text = ''
  try {
    text = readFileSync(base.config, { encoding: 'utf-8' })
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') throw error
  }
  return parseConfig(text, base.config, root)
}
