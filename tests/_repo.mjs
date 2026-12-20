import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const testsDir = dirname(fileURLToPath(import.meta.url))
export const repoRoot = resolve(testsDir, '..')

/** File URL of the build directory, with a trailing slash (for `base + 'x.js'`). */
export const buildBaseUrl = pathToFileURL(join(repoRoot, 'build')).href + '/'

/** Platform path inside the repository. */
export function repoPath(...parts) {
  return join(repoRoot, ...parts)
}

/** File URL for a file inside the repository. */
export function repoFileUrl(...parts) {
  return pathToFileURL(join(repoRoot, ...parts)).href
}
