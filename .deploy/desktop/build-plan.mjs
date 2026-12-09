// Routine changes validate source without producing installers. Packaging changes
// still exercise all native targets; only Changeset consumption on main can publish.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
import { packageName, platforms, releasePlan } from './release-plan.mjs'

const packagingDirectories = ['.deploy/desktop/', 'apps/desktop/native/', 'apps/desktop/resources/', 'patches/']
const packagingFiles = new Set([
  '.github/workflows/desktop-release.yml',
  'apps/desktop/package.json',
  'pnpm-workspace.yaml',
  '.npmrc'
])

export function affectsPackaging(file) {
  if (/(^|\/)(README|CHANGELOG|AGENTS)\.md$|\.test\.[cm]?[jt]sx?$/.test(file)) return false
  if (file.startsWith('.deploy/desktop/oss/') || file === '.deploy/desktop/validation.mjs') return false
  return (
    packagingFiles.has(file) ||
    packagingDirectories.some((directory) => file.startsWith(directory)) ||
    /^apps\/desktop\/scripts\/(build-|generate-macos-icons|verify-macos-audio-signing)/.test(file)
  )
}

export function buildPlan({ before, after, event, ref, mainSha, cwd = process.cwd() }) {
  const manual = event === 'workflow_dispatch'
  if (manual)
    assert.ok(['refs/heads/develop', 'refs/heads/main'].includes(ref), 'Manual candidates require develop or main')
  const plan = releasePlan({
    before: manual ? after : before,
    after,
    event: manual ? 'push' : event,
    ref,
    mainSha,
    cwd
  })
  if (plan.stable) return plan
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }).trim()
  let packagingChange = false
  if (event === 'pull_request') {
    const base = git('merge-base', before, after)
    const paths = git('diff', '--no-renames', '--name-only', '-z', base, after, '--').split('\0').filter(Boolean)
    packagingChange = paths.some((file) => {
      if (!affectsPackaging(file)) return false
      if (file !== 'apps/desktop/package.json') return true
      // Changesets changes only the version here; dependency or builder changes still package.
      const manifest = (sha) => {
        const value = JSON.parse(git('show', `${sha}:${file}`))
        delete value.version
        return value
      }
      if (!git('ls-tree', '--name-only', base, '--', file)) return true
      return !isDeepStrictEqual(manifest(base), manifest(after))
    })
  }
  if (!manual && !packagingChange)
    return { ...plan, build: false, matrix: { include: [] }, reason: 'No stable release or requested packaging check' }
  const manifest = JSON.parse(git('show', `${after}:apps/desktop/package.json`))
  assert.equal(manifest.name, packageName)
  const baseVersion = plan.baseVersion ?? manifest.version
  const branch = ref === 'refs/heads/main' ? 'main' : 'develop'
  const version = `${baseVersion}-candidate.${branch}.${after.slice(0, 12)}`
  return {
    build: true,
    stable: false,
    reason: manual ? 'Explicit manual candidate' : 'Packaging inputs changed',
    version,
    baseVersion,
    sha: after,
    tag: `desktop-v${version}`,
    changesets: plan.changesets ?? [],
    matrix: { include: platforms }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const plan = buildPlan({
    before: process.env.DESKTOP_RELEASE_BEFORE,
    after: process.env.DESKTOP_RELEASE_AFTER,
    event: process.env.DESKTOP_RELEASE_EVENT,
    ref: process.env.DESKTOP_RELEASE_REF,
    mainSha: process.env.DESKTOP_RELEASE_MAIN
  })
  console.log(JSON.stringify(plan))
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      `build=${plan.build}\nstable=${Boolean(plan.stable)}\nplan=${JSON.stringify(plan)}\nmatrix=${JSON.stringify(plan.matrix ?? { include: [] })}\nversion=${plan.version ?? ''}\n`
    )
}
