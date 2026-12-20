import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const testsDir = dirname(fileURLToPath(import.meta.url))
const files = readdirSync(testsDir)
  .filter((name) => /^lpms-.*-test\.mjs$/.test(name))
  .sort()

if (files.length === 0) {
  console.error('No test files found in tests/.')
  process.exit(1)
}

let failed = 0
for (const file of files) {
  process.stdout.write(`\n=== ${file} ===\n`)
  const result = spawnSync(process.execPath, [join(testsDir, file)], { stdio: 'inherit' })
  if (result.status !== 0) {
    failed += 1
    console.error(`FAILED: ${file} (exit ${result.status ?? 'unknown'})`)
  }
}

if (failed > 0) {
  console.error(`\n${failed} of ${files.length} test files failed.`)
  process.exit(1)
}
console.log(`\nAll ${files.length} test files passed.`)
