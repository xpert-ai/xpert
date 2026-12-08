import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { fixture } from './release-test-fixture.mjs'
import { services } from './services.mjs'

const toolsRequire = createRequire(new URL('./release-tools/package.json', import.meta.url))
const parseRequire = createRequire(toolsRequire.resolve('@changesets/parse'))
const { load } = parseRequire('js-yaml')
const unitWorkflow = load(
  readFileSync(new URL('../../.github/workflows/nsjail-runner-validate.yml', import.meta.url), 'utf8')
)
const jail = services.find((service) => service.image_name === 'xpert-nsjail-runner')

test('every former standalone probe input still selects exactly one NsJail image and all five probes', (t) => {
  assert.deepEqual(unitWorkflow.on.pull_request.paths, unitWorkflow.on.push.paths)
  const f = fixture(t)
  f.note('runner', [jail.name])
  let before = f.commit()
  for (const pattern of unitWorkflow.on.push.paths) {
    const file = pattern.replace('**', 'changed.py').replace('*document*', 'changed-document-tool.mjs')
    f.write(file, 'changed input')
    const after = f.commit()
    for (const [event, ref] of [
      ['pull_request', 'refs/pull/1/merge'],
      ['push', 'refs/heads/develop'],
      ['push', 'refs/heads/main']
    ]) {
      const plan = f.plan(before, after, event, ref)
      const images = plan.validationMatrix.include.filter((image) => image.image_name === jail.image_name)
      assert.equal(images.length, 1, `${event} ${ref}: ${file}`)
      assert.equal(images[0].health_check, '.deploy/nsjail-runner/check-image.cjs')
      assert.equal(plan.sha, after)
    }
    before = after
  }
})

for (const file of [
  'package.json',
  '.github/workflows/nsjail-runner-validate.yml',
  '.github/tests/nsjail-checkout.test.mjs',
  '.github/tests/nsjail-disk.test.mjs',
  '.github/scripts/prepare-nsjail-disk.sh',
  'packages/sandbox-runtime/scripts/check-document-tool.mjs'
]) {
  test(`CI-only NsJail input validates without publishing: ${file}`, (t) => {
    const f = fixture(t)
    // Pending notes must not turn a validation-only path into a release.
    f.note('pending-runner', [jail.name])
    const before = f.commit()
    f.write(file, 'changed CI input')
    const after = f.commit()
    for (const [event, ref] of [
      ['pull_request', 'refs/pull/1/merge'],
      ['push', 'refs/heads/develop'],
      ['push', 'refs/heads/main']
    ]) {
      const plan = f.plan(before, after, event, ref)
      const image = plan.validationMatrix.include.find((entry) => entry.image_name === jail.image_name)
      assert.ok(image)
      assert.equal(image.publish, false)
      assert.equal(image.tags, undefined)
      assert.ok(!plan.matrix.include.some((entry) => entry.image_name === jail.image_name))
    }
  })
}

test('deleting or renaming CI inputs retains validation without a release declaration', (t) => {
  const f = fixture(t)
  f.write('.github/scripts/prepare-nsjail-disk.sh', 'before')
  const before = f.commit()
  f.git('mv', '.github/scripts/prepare-nsjail-disk.sh', 'moved-script.sh')
  const plan = f.plan(before, f.commit(), 'push', 'refs/heads/main')
  assert.equal(plan.publish, false)
  assert.deepEqual(
    plan.validationMatrix.include.map((image) => image.image_name),
    [jail.image_name]
  )
})
