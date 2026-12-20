/** Global Log.txt writer (R/Log.txt, one JSON object per line). */
import { appendFile } from 'node:fs/promises'

export type LogEntry = Readonly<Record<string, unknown>>

/** Append one JSON line. */
export async function appendLog(file: string, entry: LogEntry): Promise<void> {
  await appendFile(file, JSON.stringify(entry) + '\n', { encoding: 'utf-8' })
}
