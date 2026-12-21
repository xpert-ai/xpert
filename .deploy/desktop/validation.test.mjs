import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { affectsDesktop, validationRequired } from './validation.mjs'
import { platforms } from './release-plan.mjs'

const toolsRequire = createRequire(new URL('./release-tools/package.json', import.meta.url))
const { load } = createRequire(toolsRequire.resolve('@changesets/parse'))('js-yaml')
const workflow = load(readFileSync(new URL('../../.github/workflows/desktop-validation.yml', import.meta.url), 'utf8'))

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'desktop-validation-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
  const write = (file, text = 'source') => {
    mkdirSync(dirname(join(cwd, file)), { recursive: true })
    writeFileSync(join(cwd, file), text)
  }
  const commit = () => {
    git('add', '.')
    git('-c', 'user.name=Desktop validation tests', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture')
    return git('rev-parse', 'HEAD')
  }
  git('init', '-q')
  write('README.md')
  return { cwd, write, commit, git, base: commit() }
}

test('both PR targets always produce a named check, with merge-queue support and no path filter', () => {
  assert.deepEqual(workflow.on.pull_request, {
    branches: ['develop', 'main'],
    types: ['opened', 'synchronize', 'reopened', 'ready_for_review', 'edited']
  })
  assert.deepEqual(workflow.on.merge_group, { types: ['checks_requested'] })
  assert.equal(workflow.on.pull_request_target, undefined)
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  assert.equal(workflow.jobs.gate.name, 'Desktop validation')
  assert.equal(workflow.jobs.gate.if, '${{ always() }}')
  assert.deepEqual(workflow.jobs.gate.needs, ['changes', 'validate'])
  assert.equal(workflow.jobs.validate.if, "needs.changes.outputs.required == 'true'")
  assert.equal(workflow.jobs.validate.strategy['fail-fast'], false)
  for (const job of [workflow.jobs.changes, workflow.jobs.validate]) {
    const checkout = job.steps.find((step) => step.uses === 'actions/checkout@v4')
    assert.equal(checkout.with?.ref, undefined, 'Use the proposed merge commit, not the unmerged PR head')
  }
})

test('develop pushes compare the complete pushed range and cannot cancel earlier push checks', (t) => {
  assert.deepEqual(workflow.on.push, { branches: ['develop'] })
  const steps = workflow.jobs.changes.steps
  assert.equal(steps.find((step) => step.uses === 'actions/checkout@v4').with['fetch-depth'], 0)
  const { env } = steps.find((step) => step.id === 'changes')
  assert.equal(
    env.DESKTOP_VALIDATION_BASE,
    '${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha || github.event.before }}'
  )
  assert.equal(env.DESKTOP_VALIDATION_HEAD, '${{ github.sha }}')
  assert.match(workflow.concurrency.group, /github\.run_id/)

  const f = fixture(t)
  f.write('packages/shadcn-ui/src/assets/portraits/avatar-01.webp')
  const first = f.commit()
  f.write('docs/example.md')
  const head = f.commit()
  assert.equal(validationRequired({ ...f, head }), true)
  assert.equal(validationRequired({ ...f, base: first, head }), false)
  assert.equal(validationRequired({ ...f, base: '0'.repeat(40), head }), true)
})

test('the standalone matrix validates every supported platform from source without packaging or publishing', () => {
  assert.deepEqual(
    workflow.jobs.validate.strategy.matrix.include
      .map(({ id, runner }) => ({ id, runner }))
      .sort((a, b) => a.id.localeCompare(b.id)),
    platforms.map(({ id, runner }) => ({ id, runner })).sort((a, b) => a.id.localeCompare(b.id))
  )
  const commands = workflow.jobs.validate.steps.map((step) => step.run ?? '').join('\n')
  assert.match(commands, /corepack pnpm install --frozen-lockfile --ignore-scripts/)
  assert.match(commands, /node \.deploy\/desktop\/dependencies\.cjs check-installed/)
  assert.match(commands, /node \.deploy\/desktop\/build\.mjs/)
  assert.doesNotMatch(JSON.stringify(workflow), /secrets\.|release-plan\.mjs|package\.mjs|release\.mjs|upload-artifact/)
})

test('the actual gate fails closed for failed, cancelled, missing and unexpected skipped validation', () => {
  const gate = workflow.jobs.gate.steps[0]
  for (const changes of ['success', 'failure', 'cancelled', 'skipped'])
    for (const required of ['true', 'false', ''])
      for (const validation of ['success', 'failure', 'cancelled', 'skipped', '']) {
        const result = spawnSync('bash', ['-c', gate.run], {
          env: {
            ...process.env,
            CHANGES_RESULT: changes,
            VALIDATION_REQUIRED: required,
            VALIDATION_RESULT: validation
          },
          encoding: 'utf8'
        })
        const expected =
          changes === 'success' &&
          ((required === 'true' && validation === 'success') || (required === 'false' && validation === 'skipped'))
        assert.equal(result.status === 0, expected, JSON.stringify({ changes, required, validation }))
      }
})

test('all isolated source and dependency inputs trigger validation without a Desktop Changeset', () => {
  for (const file of [
    'apps/desktop/src/catalog/NewComponent.tsx',
    'apps/desktop/tests/catalog-dialog.test.cjs',
    'packages/contracts/src/index.ts',
    'packages/desktop-protocol/process-supervisor.js',
    'packages/shadcn-ui/src/index.ts',
    'libs/template-installation/client.ts',
    'libs/utils/date-time.ts',
    'patches/library.patch',
    '.deploy/desktop/pnpm-lock.yaml',
    '.npmrc',
    'package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    'tsconfig.base.json',
    '.github/workflows/desktop-validation.yml',
    'packages/plugin-sdk/src/lib/agent/runtime/process-supervisor.ts'
  ])
    assert.equal(affectsDesktop([file]), true, file)
  assert.equal(
    affectsDesktop([
      'docs/guide.mdx',
      '.changeset/server-only.md',
      'packages/server-ai/src/example.ts',
      'apps/desktop/docs/desktop-shell.md',
      'apps/desktop/README.md',
      '.deploy/desktop/README.md',
      'packages/contracts/CHANGELOG.md'
    ]),
    false
  )
  assert.equal(affectsDesktop(['apps/desktop/src/instructions.md']), true)
})

test('a Changesets release skips the matrix even with unrelated root lock churn, but mixed source changes run it', (t) => {
  const f = fixture(t)
  const version = (value) => {
    for (const path of ['apps/desktop', 'packages/contracts', 'packages/desktop-protocol', 'packages/shadcn-ui']) {
      f.write(
        `${path}/package.json`,
        JSON.stringify({ name: path, version: value, dependencies: { shared: 'workspace:*' } })
      )
      f.write(`${path}/CHANGELOG.md`, value)
    }
  }
  version('1.0.0')
  f.write('.deploy/desktop/pnpm-lock.yaml', 'isolated')
  f.write('pnpm-lock.yaml', 'old')
  f.write('.changeset/desktop.md')
  const base = f.commit()
  version('1.0.1')
  f.git('rm', '.changeset/desktop.md')
  f.write('pnpm-lock.yaml', 'new')
  f.write('apps/api/package.json', '{"version":"2.0.0"}')
  const release = f.commit()
  assert.equal(validationRequired({ ...f, base, head: release }), false)
  f.write('packages/shadcn-ui/src/button.tsx')
  const mixed = f.commit()
  assert.equal(validationRequired({ ...f, base, head: mixed }), true)

  const output = join(f.cwd, 'github-output')
  const detect = (head) =>
    execFileSync(process.execPath, [fileURLToPath(new URL('./validation.mjs', import.meta.url))], {
      cwd: f.cwd,
      env: { ...process.env, DESKTOP_VALIDATION_BASE: base, DESKTOP_VALIDATION_HEAD: head, GITHUB_OUTPUT: output },
      encoding: 'utf8'
    })
  detect(release)
  assert.match(detect(mixed), /packages\/shadcn-ui\/src\/button\.tsx/)
  assert.equal(readFileSync(output, 'utf8'), 'required=false\nrequired=true\n')
})

test('version changes cannot hide dependencies, build settings, entry points or invalid versions', (t) => {
  const f = fixture(t)
  const file = 'apps/desktop/package.json'
  const write = (version, extra = {}) => f.write(file, JSON.stringify({ name: 'desktop', version, ...extra }))
  write('1.0.0')
  const base = f.commit()
  assert.equal(validationRequired({ ...f, head: base }), true, 'added manifest')
  for (const extra of [
    { dependencies: { electron: '44.4.5' } },
    { build: { asar: true } },
    { main: 'other.cjs' },
    { version: 'invalid' },
    { version: '0.9.0' },
    { version: undefined }
  ]) {
    write('1.0.1', extra)
    assert.equal(validationRequired({ ...f, base, head: f.commit() }), true, JSON.stringify(extra))
  }
  f.write(file, '{')
  assert.throws(() => validationRequired({ ...f, base, head: f.commit() }), SyntaxError)
  f.git('rm', file)
  assert.equal(validationRequired({ ...f, base, head: f.commit() }), true, 'deleted manifest')
})

test('the root lock only matters as a fallback and the isolated lock always matters', (t) => {
  const f = fixture(t)
  f.write('pnpm-lock.yaml', 'first')
  const fallback = f.commit()
  assert.equal(validationRequired({ ...f, head: fallback }), true)
  f.write('.deploy/desktop/pnpm-lock.yaml', 'isolated')
  const base = f.commit()
  f.write('pnpm-lock.yaml', 'second')
  const rootOnly = f.commit()
  assert.equal(validationRequired({ ...f, base, head: rootOnly }), false)
  f.write('.deploy/desktop/pnpm-lock.yaml', 'changed')
  assert.equal(validationRequired({ ...f, base, head: f.commit() }), true)
  f.git('rm', '.deploy/desktop/pnpm-lock.yaml')
  assert.equal(validationRequired({ ...f, base, head: f.commit() }), true)
})

test('repository scripts and dependencies are isolated, while pnpm setup changes still run the matrix', (t) => {
  const f = fixture(t)
  f.write('package.json', '{"packageManager":"pnpm@10.24.0"}')
  const base = f.commit()
  f.write('package.json', '{"packageManager":"pnpm@10.24.0","scripts":{"api":"build"},"devDependencies":{"foo":"1"}}')
  assert.equal(validationRequired({ ...f, base, head: f.commit() }), false)
  f.write('package.json', '{"packageManager":"pnpm@10.25.0"}')
  assert.equal(validationRequired({ ...f, base, head: f.commit() }), true)
})

test('complete Git diffs detect Desktop changes beyond API file limits and renamed or deleted inputs', (t) => {
  const f = fixture(t)
  for (let index = 0; index < 350; index++) f.write(`docs/${index}.md`)
  f.write('apps/desktop/src/new.ts')
  const added = f.commit()
  assert.equal(validationRequired({ ...f, head: added }), true)
  f.git('mv', 'apps/desktop/src/new.ts', 'docs/moved.md')
  assert.equal(validationRequired({ ...f, base: added, head: f.commit() }), true)
  f.write('apps/desktop/src/deleted.ts')
  const beforeDeletion = f.commit()
  f.git('rm', 'apps/desktop/src/deleted.ts')
  assert.equal(validationRequired({ ...f, base: beforeDeletion, head: f.commit() }), true)
})

test('unrelated PRs resolve to a successful no-change gate, while unavailable history never bypasses it', (t) => {
  const f = fixture(t)
  f.write('docs/example.md')
  assert.equal(validationRequired({ ...f, head: f.commit() }), false)
  assert.throws(() => validationRequired({ ...f, head: 'HEAD' }), /exact base and head commit/)
  assert.throws(() => validationRequired({ ...f, head: 'a'.repeat(40) }), /Command failed/)
})
