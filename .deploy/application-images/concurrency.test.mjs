import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const toolsRequire = createRequire(new URL('./release-tools/package.json', import.meta.url))
const { load } = createRequire(toolsRequire.resolve('@changesets/parse'))('js-yaml')
const workflow = (name) => load(readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8'))

test('new PR revisions cancel obsolete validation without cancelling branch or release publication', () => {
  const groups = new Set()
  for (const name of [
    'docker-publish',
    'execution-identity',
    'database-migrations',
    'nsjail-runner-validate',
    'sandbox-runtime-publish'
  ]) {
    const { concurrency } = workflow(name)
    assert.match(
      concurrency.group,
      name === 'docker-publish'
        ? /github.event.pull_request.number \|\| github.run_id/
        : /github.event.pull_request.number \|\| github.ref/
    )
    assert.ok(!groups.has(concurrency.group), `${name} must not cancel another workflow`)
    groups.add(concurrency.group)
    for (const event of ['pull_request', 'push', 'workflow_dispatch']) {
      assert.equal(
        runInNewContext(concurrency['cancel-in-progress'].slice(3, -2), {
          github: { event_name: event }
        }),
        event === 'pull_request',
        `${name}: ${event}`
      )
    }
  }
  assert.equal(workflow('publish-npm-packages').concurrency['cancel-in-progress'], false)
  assert.equal(workflow('retry-application-image-publication').concurrency['cancel-in-progress'], false)
  assert.deepEqual(workflow('desktop-release').concurrency, {
    group: 'desktop-release-${{ github.ref }}',
    queue: 'max'
  })
  assert.deepEqual(workflow('desktop-oss').concurrency, { group: 'bosi-oss-publisher', queue: 'max' })
})

test('image publishers queue per image across normal and recovery runs', () => {
  for (const name of ['docker-publish', 'retry-application-image-publication']) {
    assert.deepEqual(workflow(name).jobs.publish.concurrency, {
      group: 'application-image-publication-${{ matrix.image_name }}',
      queue: 'max'
    })
  }
})

test('the required Desktop gate retains six-platform coverage and runs only on main pushes', () => {
  const { on, jobs } = workflow('desktop-validation')
  assert.deepEqual(on.push.branches, ['main'])
  assert.equal(on.push.paths, undefined)
  assert.equal(on.pull_request, undefined)
  assert.equal(on.merge_group, undefined)
  assert.equal(jobs.gate.name, 'Desktop validation')
  assert.equal(jobs.gate.if, '${{ always() }}')
  assert.equal(jobs.validate.strategy.matrix.include.length, 6)
  assert.ok(jobs.validate.steps.some((step) => step.run === 'node .deploy/desktop/build.mjs'))
})
