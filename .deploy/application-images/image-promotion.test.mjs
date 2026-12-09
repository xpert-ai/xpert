import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canPromoteImage } from './image-promotion.mjs'
import { fixture } from './release-test-fixture.mjs'

test('a later unrelated main push does not strand a completed API image', (t) => {
  const f = fixture(t)
  f.write('packages/server-ai/src/fix.ts', 'API repair')
  const sha = f.commit()
  f.write('README.md', 'docs')
  f.write('apps/desktop/src/change.tsx', 'desktop')
  f.write('apps/cloud/src/change.ts', 'web')
  f.note('desktop', ['@xpert-ai/desktop'])
  const head = f.commit()
  assert.equal(canPromoteImage({ imageName: 'xpert-api', sha, head, git: f.git }), true)
  assert.equal(canPromoteImage({ imageName: 'xpert-webapp', sha, head, git: f.git }), false)
})

for (const file of [
  'packages/server-ai/src/fix.ts',
  'packages/contracts/src/shared.ts',
  'patches/library.patch',
  'apps/api/package.json'
]) {
  test(`a newer ${file} prevents an older API image from advancing aliases`, (t) => {
    const f = fixture(t)
    f.write(file, 'changed')
    assert.equal(canPromoteImage({ imageName: 'xpert-api', sha: f.initial, head: f.commit(), git: f.git }), false)
  })
}

test('rename and deletion cannot bypass image promotion protection', (t) => {
  const f = fixture(t)
  f.write('packages/server-ai/src/old.ts', 'source')
  const sha = f.commit()
  f.git('mv', 'packages/server-ai/src/old.ts', 'moved.ts')
  assert.equal(canPromoteImage({ imageName: 'xpert-api', sha, head: f.commit(), git: f.git }), false)
})

test('promotion rejects missing history, non-ancestor sources and unknown images', (t) => {
  const f = fixture(t)
  assert.equal(canPromoteImage({ imageName: 'xpert-api', sha: f.initial, head: f.initial, git: f.git }), true)
  assert.throws(() => canPromoteImage({ imageName: 'other', sha: f.initial, head: f.initial, git: f.git }), /Unknown/)
  assert.throws(() => canPromoteImage({ imageName: 'xpert-api', sha: f.initial, head: 'a'.repeat(40), git: f.git }))
  f.write('README.md', 'first branch')
  const sha = f.commit()
  f.git('checkout', '--detach', f.initial)
  f.write('README.md', 'second branch')
  assert.throws(() => canPromoteImage({ imageName: 'xpert-api', sha, head: f.commit(), git: f.git }))
})
