import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'

const toolsRequire = createRequire(new URL('./release-tools/package.json', import.meta.url))
const parseRequire = createRequire(toolsRequire.resolve('@changesets/parse'))
const { load } = parseRequire('js-yaml')
const workflow = (name) => load(readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8'))
const validation = workflow('desktop-validation').jobs.validate
const packaging = workflow('desktop-release').jobs.build

test('source validation and packaging share only dependency and Electron downloads', () => {
  const caches = [validation, packaging].map((job) => {
    const steps = job.steps
    const prepare = steps.findIndex((step) => step.run?.includes('dependencies.cjs prepare'))
    const locate = steps.findIndex((step) => step.id === 'downloads')
    const restore = steps.findIndex((step) => step.name === 'Cache Desktop dependencies and Electron downloads')
    const install = steps.findIndex((step) => step.name === 'Install Desktop dependencies')
    assert.ok(prepare < locate && locate < restore && restore < install)
    assert.equal(steps[locate]['working-directory'], steps[install]['working-directory'])
    assert.match(steps[locate].run, /corepack pnpm store path --silent/)
    assert.equal(steps[restore].uses, 'actions/cache@v4')
    assert.ok(
      steps[locate].run.includes(
        'echo "electron_config_cache=$RUNNER_TEMP/desktop-downloads/electron" >> "$GITHUB_ENV"'
      )
    )
    assert.ok(
      steps[locate].run.includes('echo "ELECTRON_CACHE=$RUNNER_TEMP/desktop-downloads/electron" >> "$GITHUB_ENV"')
    )
    assert.deepEqual(steps[restore].with.path.trim().split('\n'), [
      '${{ steps.downloads.outputs.pnpm_store }}',
      '${{ env.electron_config_cache }}'
    ])
    for (const step of steps.slice(install)) {
      assert.doesNotMatch(step.if ?? '', /cache-hit|downloads/)
    }
    assert.match(steps[install].run, /corepack pnpm install --frozen-lockfile --ignore-scripts/)
    assert.match(steps[install].run, /dependencies.cjs check-installed/)
    assert.match(steps[install].run, /node node_modules\/electron\/install.js/)
    assert.ok(steps.some((step) => step.run === 'node --test .deploy/desktop/installed/*.test.mjs'))
    assert.ok(steps.some((step) => step.run === 'node .deploy/desktop/build.mjs' && !step.if))
    return steps[restore].with
  })
  assert.deepEqual(caches[0], caches[1])
  for (const part of ['runner.os', 'runner.arch', 'steps.node.outputs.node-version', 'pnpm-10.24.0']) {
    assert.ok(caches[0].key.includes(part))
    assert.ok(caches[0]['restore-keys'].includes(part))
  }
  assert.match(caches[0].key, /hashFiles\('\.deploy\/desktop\/pnpm-lock.yaml', 'patches\/\*\*'\)/)
})

test('only packaging saves the separate builder tools cache', () => {
  const caches = (job) => job.steps.filter((step) => step.uses === 'actions/cache@v4')
  assert.equal(caches(validation).length, 1)
  assert.equal(caches(packaging).length, 2)
  const builder = caches(packaging)[1].with
  assert.equal(builder.path, '${{ env.ELECTRON_BUILDER_CACHE }}')
  const locate = packaging.steps.find((step) => step.id === 'downloads')
  assert.ok(
    locate.run.includes(
      'echo "ELECTRON_BUILDER_CACHE=$RUNNER_TEMP/desktop-downloads/electron-builder" >> "$GITHUB_ENV"'
    )
  )
  for (const part of ['runner.os', 'runner.arch', 'steps.node.outputs.node-version']) {
    assert.ok(builder.key.includes(part))
    assert.ok(builder['restore-keys'].includes(part))
  }
  assert.match(builder.key, /hashFiles\('\.deploy\/desktop\/pnpm-lock.yaml'\)/)
  assert.doesNotMatch(JSON.stringify(caches(packaging)), /node_modules|installers|secrets\.|\/dist/)
})
