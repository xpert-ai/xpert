// Report a result for every PR, merge group and develop push, including unrelated changes.
// Inspect the complete Git diff locally so API pagination never omits a Desktop input.
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { packages } from './dependencies.cjs'

const semver = createRequire(new URL('./release-tools/package.json', import.meta.url))('semver')
const manifests = new Set(packages.map((directory) => `${directory}/package.json`))
const directories = [
  ...packages.map((directory) => `${directory}/`),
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
  return paths.some((path) => {
    if (/(^|\/)(README|CHANGELOG|AGENTS)\.md$/.test(path)) return false
    if (path === 'apps/desktop/design-qa.md' || (path.startsWith('apps/desktop/docs/') && path.endsWith('.md')))
      return false
    return files.has(path) || directories.some((directory) => path.startsWith(directory))
  })
}

function manifestAffectsDesktop(file, before, after) {
  if (file === 'package.json') {
    // Setup uses the repository's package manager. The isolated install uses .deploy/desktop/package.json.
    return ['packageManager', 'devEngines', 'engines', 'pnpm'].some(
      (key) => JSON.stringify(before[key]) !== JSON.stringify(after[key])
    )
  }
  const { version: previous, ...oldManifest } = before
  const { version: next, ...newManifest } = after
  if (!semver.valid(previous) || !semver.valid(next) || semver.lt(next, previous)) return true
  // Preserve key order because conditional exports are resolved in declaration order.
  return JSON.stringify(oldManifest) !== JSON.stringify(newManifest)
}

function firstDesktopChange({ base, head, cwd = process.cwd() }) {
  if (![base, head].every((sha) => /^[a-f0-9]{40}$/.test(sha ?? '')))
    throw new Error('Desktop validation requires exact base and head commit SHAs')
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })
  // GitHub uses an all-zero before SHA when the branch is created.
  if (base === '0'.repeat(40)) {
    git('rev-parse', '--verify', `${head}^{commit}`)
    return 'new branch'
  }
  // With rename detection disabled each change is a status/path pair, including both sides of moves.
  const changes = git('diff', '--no-renames', '--name-status', '-z', base, head, '--').split('\0')
  for (let i = 0; i < changes.length - 1; i += 2) {
    const status = changes[i]
    const file = changes[i + 1]
    if (!affectsDesktop([file])) continue
    // dependencies.cjs only falls back to the root lock when the isolated lock is absent.
    if (file === 'pnpm-lock.yaml') {
      const lock = git('ls-tree', head, '--', '.deploy/desktop/pnpm-lock.yaml')
      if (/^100(644|755) blob /.test(lock)) continue
    }
    if (status === 'M' && (file === 'package.json' || manifests.has(file))) {
      const read = (sha) => JSON.parse(git('show', `${sha}:${file}`))
      if (!manifestAffectsDesktop(file, read(base), read(head))) continue
    }
    return file
  }
  return null
}

export function validationRequired(options) {
  return firstDesktopChange(options) !== null
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const input = firstDesktopChange({
    base: process.env.DESKTOP_VALIDATION_BASE,
    head: process.env.DESKTOP_VALIDATION_HEAD
  })
  if (!process.env.GITHUB_OUTPUT) throw new Error('GitHub Actions output file is required')
  appendFileSync(process.env.GITHUB_OUTPUT, `required=${input !== null}\n`)
  console.log(
    input ? `Desktop validation triggered by ${JSON.stringify(input)}` : 'No changes require native Desktop tests.'
  )
}
