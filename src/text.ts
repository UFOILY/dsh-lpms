/** Shared text helpers. */

/** Character count. The count ignores whitespace and counts Unicode code points. */
export function countChars(text: string): number {
  let count = 0
  for (const _ of text.replace(/\s+/g, '')) count += 1
  return count
}

/** Normalize line endings to \n. */
export function normalizeNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n')
}

/** Strip the leading bullet and surrounding whitespace from a memory line. */
export function stripBullet(line: string): string {
  return line.replace(/^[\s\-*·•]+/, '').replace(/\s+$/, '')
}

/** Normalize a section name: drop # ! ！ whitespace : ：. */
export function normalizeSectionName(raw: string): string {
  return raw.replace(/[#!！\s:：]/g, '')
}

/** Collapse a value into a single line (one memory entry per line). */
export function toSingleLine(input: string): string {
  return input.replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim()
}
