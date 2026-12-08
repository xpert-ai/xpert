import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, tags } from './release-test-fixture.mjs'
import { services } from './services.mjs'

const names = (plan) => plan.matrix.include.map((image) => image.image_name)

test('main ignores Desktop CI and documentation changes even with pending application notes', (t) => {
  const f = fixture(t)
  f.note(
    'pending',
    services.map((service) => service.name)
  )
  const before = f.commit()
  f.write('.github/workflows/desktop-validation.yml', 'desktop CI')
  f.write('.deploy/desktop/build-plan.mjs', 'desktop tooling')
  f.write('README.md', 'docs')
  const plan = f.plan(before, f.commit(), 'push', 'refs/heads/main')
  assert.equal(plan.publish, false)
  assert.equal(plan.validate, false)
  assert.deepEqual(names(plan), [])
  assert.deepEqual(plan.validationMatrix.include, [])
})

for (const [file, expected] of [
  ['packages/server-ai/src/example.ts', ['xpert-api']],
  ['apps/cloud/src/example.ts', ['xpert-webapp']],
  ['packages/contracts/src/example.ts', ['xpert-api', 'xpert-webapp']],
  ['patches/library.patch', ['xpert-api', 'xpert-webapp']],
  ['packages/plugin-sdk/src/lib/connector/integration.interface.ts', ['xpert-api', 'xpert-webapp']],
  ['.github/workflows/build-application-images.yml', ['xpert-api', 'xpert-webapp', 'xpert-nsjail-runner']]
])
  test(`main selects all affected consumers of ${file}`, (t) => {
    const f = fixture(t)
    f.write(file, 'changed')
    const after = f.commit()
    const plan = f.plan(f.initial, after, 'push', 'refs/heads/main')
    assert.deepEqual(names(plan), expected)
    assert.equal(plan.publish, true)
    for (const image of plan.validationMatrix.include) {
      assert.equal(image.publish, true)
      assert.ok(image.health_check)
      assert.deepEqual(tags(image), [`sha-${after}`, 'main', 'latest'])
    }
  })

test('main publishes only a declared NsJail release when the other services are unchanged', (t) => {
  const f = fixture(t)
  f.note('jail', [services[2].name])
  f.write('.deploy/nsjail-runner/runner.py', 'runtime change')
  assert.deepEqual(names(f.plan(f.initial, f.commit(), 'push', 'refs/heads/main')), ['xpert-nsjail-runner'])
})

test('main preserves affected-image detection for deleted and renamed source inputs', (t) => {
  const f = fixture(t)
  f.write('apps/cloud/src/removed.ts', 'source')
  const before = f.commit()
  f.git('mv', 'apps/cloud/src/removed.ts', 'moved.ts')
  assert.deepEqual(names(f.plan(before, f.commit(), 'push', 'refs/heads/main')), ['xpert-webapp'])
})
