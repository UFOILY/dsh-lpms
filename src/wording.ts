/**
 * Wording access. All user/model-facing copy lives in
 * Config/custom_config.json#wording; source files carry no copy of their own.
 */

export type Wording = Readonly<Record<string, unknown>>

/** Read a dotted key from the wording tree; returns `fallback` when absent. */
export function wordingString(wording: Wording, key: string, fallback = ''): string {
  let current: unknown = wording
  for (const part of key.split('.')) {
    if (current === null || typeof current !== 'object' || Array.isArray(current)) return fallback
    current = (current as Record<string, unknown>)[part]
  }
  return typeof current === 'string' ? current : fallback
}

/** Replace `{name}` placeholders; unknown placeholders are left untouched. */
export function fillTemplate(template: string, values: Readonly<Record<string, string | number>>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = values[name]
    return value === undefined ? match : String(value)
  })
}
