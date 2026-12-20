/** Note.txt: parsing, serialization, section mapping. */
import { readFile } from 'node:fs/promises'
import type { SessionPaths } from './config.js'
import { countChars, normalizeNewlines, normalizeSectionName, stripBullet } from './text.js'

export interface NoteSection {
  name: string
  lines: string[]
}

export interface NoteDoc {
  sections: NoteSection[]
}

export class NoteFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NoteFormatError'
  }
}

const HEADER = /^#{3,}\s*(.*?)\s*[:：]\s*$/

/** Read this session's Notes/Note.txt; returns null when the file does not exist. */
export async function readNoteText(session: SessionPaths): Promise<string | null> {
  try {
    const text = await readFile(session.note, { encoding: 'utf-8' })
    return text.replace(/\r\n?/g, '\n')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/**
 * Parse Note.txt. An empty file is a valid empty document.
 * Throws NoteFormatError for malformed content: text before the first section
 * header, a header without a name, or a duplicated section name.
 * In-memory section order is the section ID order (1-based).
 */
export function parseNote(raw: string): NoteDoc {
  const sections: NoteSection[] = []
  const seen = new Set<string>()
  let current: NoteSection | undefined
  const lines = normalizeNewlines(raw).split('\n')

  lines.forEach((line, index) => {
    const trimmed = line.trim()
    if (trimmed === '') return
    const header = HEADER.exec(trimmed)
    if (header) {
      const name = normalizeSectionName(header[1] ?? '')
      if (name === '') throw new NoteFormatError(`第 ${index + 1} 行的分区标题没有名称`)
      if (seen.has(name)) throw new NoteFormatError(`第 ${index + 1} 行：分区「${name}」重复出现`)
      seen.add(name)
      current = { name, lines: [] }
      sections.push(current)
      return
    }
    if (current === undefined) {
      throw new NoteFormatError(`第 ${index + 1} 行不在任何 \`####\` 分区标题之下`)
    }
    current.lines.push(line.replace(/\s+$/, ''))
  })

  return { sections }
}

export function serializeNote(doc: NoteDoc): string {
  const chunks = doc.sections.map((section) =>
    section.lines.length === 0 ? `####${section.name}:` : `####${section.name}:\n${section.lines.join('\n')}`
  )
  return chunks.length === 0 ? '' : chunks.join('\n\n') + '\n'
}

export function docCharCount(doc: NoteDoc): number {
  return countChars(serializeNote(doc))
}

/** Index of a section by its normalized name, or -1. */
export function findSectionIndex(doc: NoteDoc, name: string): number {
  return doc.sections.findIndex((section) => section.name === name)
}

/** Memory lines as plain text (bullets stripped), used for fuzzy matching. */
export function memoryTexts(section: NoteSection): string[] {
  return section.lines.map((line) => stripBullet(line))
}
