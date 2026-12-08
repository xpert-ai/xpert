// Required checks must report a result for every PR, including unrelated changes.
// Inspect the complete Git diff locally so API pagination never omits a Desktop input.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const directories = [
  'apps/desktop/',
  'packages/contracts/',
  'packages/desktop-protocol/',
  'packages/shadcn-ui/',
  'libs/template-installation/',
  'libs/utils/',
  'patches/',
  '.deploy/desktop/'
]
const files = new Set([
  '.npmrc',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.base.json',
  '.github/workflows/desktop-validation.yml',
  '.github/workflows/desktop-release.yml',
  '.github/workflows/desktop-oss.yml',
  'packages/plugin-sdk/src/lib/agent/runtime/process-supervisor.ts'
])

export function affectsDesktop(paths) {
  return paths.some((path) => files.has(path) || directories.some((directory) => path.startsWith(directory)))
}

export function validationRequired({ base, head, cwd = process.cwd() }) {
  if (![base, head].every((sha) => /^[a-f0-9]{40}$/.test(sha ?? '')))
    throw new Error('Desktop validation requires exact base and merge commit SHAs')
  const paths = execFileSync('git', ['diff', '--no-renames', '--name-only', '-z', base, head, '--'], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  })
    .split('\0')
    .filter(Boolean)
  return affectsDesktop(paths)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const required = validationRequired({
    base: process.env.DESKTOP_VALIDATION_BASE,
    head: process.env.DESKTOP_VALIDATION_HEAD
  })
  if (!process.env.GITHUB_OUTPUT) throw new Error('GitHub Actions output file is required')
  appendFileSync(process.env.GITHUB_OUTPUT, `required=${required}\n`)
  console.log(required ? 'Desktop source validation is required.' : 'No Desktop inputs changed.')
}
