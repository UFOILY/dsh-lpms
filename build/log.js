/** Global Log.txt writer (R/Log.txt, one JSON object per line). */
import { appendFile } from 'node:fs/promises';
/** Append one JSON line. */
export async function appendLog(file, entry) {
    await appendFile(file, JSON.stringify(entry) + '\n', { encoding: 'utf-8' });
}
