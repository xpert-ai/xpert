import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { affectsPackaging, buildPlan } from './build-plan.mjs'
import { packageName, platforms } from './release-plan.mjs'

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'desktop-build-plan-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const write = (file, value) => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true })
    writeFileSync(join(cwd, file), value)
  }
  const manifest = (version, extra = {}) =>
    write('apps/desktop/package.json', JSON.stringify({ name: packageName, private: true, version, ...extra }))
  const note = () => write('.changeset/desktop.md', `---\n'${packageName}': patch\n---\nDesktop change.\n`)
  const commit = () => {
    git('add', '.')
    git('-c', 'user.name=Desktop tests', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture')
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q')
  manifest('1.0.0')
  write('.changeset/config.json', JSON.stringify({ privatePackages: { version: true } }))
  const initial = commit()
  const plan = (before, after, event = 'pull_request', ref = 'refs/pull/1/merge') =>
    buildPlan({ cwd, before, after, event, ref })
  return { cwd, git, write, manifest, note, commit, initial, plan }
}

test('ordinary source changes and new Desktop notes never create automatic candidates', (t) => {
  const f = fixture(t)
  f.write('apps/desktop/src/catalog.tsx', 'source')
  f.note()
  const head = f.commit()
  for (const [event, ref] of [
    ['pull_request', 'refs/pull/1/merge'],
    ['push', 'refs/heads/develop'],
    ['push', 'refs/heads/main']
  ]) {
    const plan = f.plan(f.initial, head, event, ref)
    assert.equal(plan.build, false)
    assert.equal(plan.stable, false)
    assert.deepEqual(plan.matrix.include, [])
  }
})

test('stable main releases still require consumed notes and build every native target', (t) => {
  const f = fixture(t)
  f.note()
  const before = f.commit()
  f.git('rm', '.changeset/desktop.md')
  f.manifest('1.0.1')
  const after = f.commit()
  const release = f.plan(before, after, 'push', 'refs/heads/main')
  assert.equal(release.build, true)
  assert.equal(release.stable, true)
  assert.equal(release.version, '1.0.1')
  assert.deepEqual(release.matrix.include, platforms)
  assert.equal(f.plan(before, after).build, false, 'A version-only PR must not package another candidate')
  assert.equal(f.plan(before, after, 'push', 'refs/heads/develop').build, false)
})

test('packaging changes validate all six targets without requiring a Changeset', (t) => {
  const f = fixture(t)
  f.write('.deploy/desktop/package.mjs', 'packaging repair')
  const after = f.commit()
  const plan = f.plan(f.initial, after)
  assert.equal(plan.build, true)
  assert.equal(plan.stable, false)
  assert.equal(plan.version, `1.0.0-candidate.develop.${after.slice(0, 12)}`)
  assert.deepEqual(plan.matrix.include, platforms)
  assert.deepEqual(plan.changesets, [])
  assert.equal(f.plan(f.initial, after, 'push', 'refs/heads/main').build, false)
})

test('manifest changes distinguish dependency and builder configuration from version-only edits', (t) => {
  const f = fixture(t)
  f.manifest('1.0.1')
  const versioned = f.commit()
  assert.equal(f.plan(f.initial, versioned).build, false)
  f.manifest('1.0.1', { dependencies: { electron: '40.0.0' } })
  const dependencies = f.commit()
  assert.equal(f.plan(versioned, dependencies).build, true)
  f.manifest('1.0.1', { dependencies: { electron: '40.0.0' }, build: { asar: true } })
  assert.equal(f.plan(dependencies, f.commit()).build, true)
})

test('packaging detection covers native inputs but excludes routine renderer, release notes and tests', () => {
  for (const file of [
    '.deploy/desktop/pnpm-lock.yaml',
    '.deploy/desktop/package.mjs',
    '.deploy/desktop/smoke-packaged.cjs',
    'apps/desktop/resources/entitlements.mac.plist',
    'apps/desktop/native/audio-capture/AudioCapture.swift',
    'apps/desktop/scripts/build-windows-shell.mjs',
    'apps/desktop/scripts/verify-macos-audio-signing.cjs',
    'apps/desktop/package.json',
    'patches/electron.patch',
    'pnpm-workspace.yaml',
    '.npmrc',
    '.github/workflows/desktop-release.yml'
  ])
    assert.equal(affectsPackaging(file), true, file)
  for (const file of [
    'apps/desktop/src/catalog/New.tsx',
    '.changeset/desktop.md',
    '.deploy/desktop/package.test.mjs',
    '.deploy/desktop/README.md',
    '.deploy/desktop/oss/stages.py',
    '.deploy/desktop/validation.mjs'
  ])
    assert.equal(affectsPackaging(file), false, file)
})

test('deletions and renames out of packaging paths still trigger a packaging check', (t) => {
  const f = fixture(t)
  f.write('apps/desktop/resources/icon.svg', 'icon')
  const before = f.commit()
  f.git('mv', 'apps/desktop/resources/icon.svg', 'moved.svg')
  assert.equal(f.plan(before, f.commit()).build, true)
})

test('manual candidates are unsigned release plans and cannot authorize stable publication', (t) => {
  const f = fixture(t)
  for (const branch of ['develop', 'main']) {
    const plan = f.plan(undefined, f.initial, 'workflow_dispatch', `refs/heads/${branch}`)
    assert.equal(plan.build, true)
    assert.equal(plan.stable, false)
    assert.equal(plan.version, `1.0.0-candidate.${branch}.${f.initial.slice(0, 12)}`)
    assert.deepEqual(plan.matrix.include, platforms)
  }
  assert.throws(() => f.plan(undefined, f.initial, 'workflow_dispatch', 'refs/tags/v1.0.0'), /develop or main/)
})

test('invalid release evidence still fails before the automatic-build suppression', (t) => {
  const f = fixture(t)
  f.note()
  const before = f.commit()
  f.manifest('1.0.1')
  assert.throws(() => f.plan(before, f.commit(), 'push', 'refs/heads/main'), /consume/)
})

test('the workflow CLI emits an empty matrix for ordinary pushes', (t) => {
  const f = fixture(t)
  f.note()
  const after = f.commit()
  const output = join(f.cwd, 'outputs')
  execFileSync(process.execPath, [fileURLToPath(new URL('./build-plan.mjs', import.meta.url))], {
    cwd: f.cwd,
    env: {
      ...process.env,
      DESKTOP_RELEASE_BEFORE: f.initial,
      DESKTOP_RELEASE_AFTER: after,
      DESKTOP_RELEASE_EVENT: 'push',
      DESKTOP_RELEASE_REF: 'refs/heads/develop',
      DESKTOP_RELEASE_MAIN: f.initial,
      GITHUB_OUTPUT: output
    }
  })
  const result = readFileSync(output, 'utf8')
  assert.match(result, /^build=false$/m)
  assert.match(result, /^stable=false$/m)
  assert.match(result, /^matrix=\{"include":\[\]\}$/m)
})
