import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { affectsImage, requiresImageRelease, services } from './services.mjs'
import { releasePlan } from './release-plan.mjs'
import { assertUnversionedTags, fixture, mainSyncFixture, tags } from './release-test-fixture.mjs'
const [api, web, jail] = services
const contracts = '@xpert-ai/contracts'

test('NsJail release and validation track the shared Compute and Document rootfs inputs', () => {
  for (const file of [
    'packages/sandbox-runtime/images/compute/runtime/manifest.json',
    'packages/sandbox-runtime/images/compute/runtime/smoke.mjs',
    'packages/sandbox-runtime/images/browser/runtime/runner-host.mjs',
    'packages/server-ai/src/sandbox/sandbox-job/runtime-definitions/compute-node-python-v1.json',
    'packages/server-ai/src/sandbox/sandbox-job/runtime-definitions/document-node-20-v1.json',
    'packages/server-ai/src/sandbox/sandbox-job/runtime-definitions/document-java-17-v1.json',
    'packages/sandbox-runtime/images/document-node/Dockerfile',
    'packages/sandbox-runtime/images/document-java/requirements.txt',
    'packages/sandbox-runtime/scripts/install-document-dependencies.mjs',
    'packages/sandbox-runtime/scripts/install-document-ocr.mjs',
    'packages/sandbox-runtime/scripts/verify-document-runtime.mjs'
  ]) {
    assert.equal(affectsImage(jail, [file]), true, file)
    assert.equal(requiresImageRelease(jail, [file]), true, file)
  }
})

test('newly merged main versions retain downstream notes and authorize only candidates', (t) => {
  const f = mainSyncFixture(t)
  assert.throws(() => f.plan(f.before, f.after), /consume all pending/)
  for (const [event, ref, channel] of [
    ['push', 'refs/heads/develop', 'develop'],
    ['pull_request', 'refs/pull/1/merge', 'pr']
  ]) {
    const plan = f.plan(f.before, f.after, event, ref, f.main)
    assert.equal(plan.publish, event === 'push')
    assert.deepEqual(
      plan.matrix.include.map((image) => image.image_name),
      ['xpert-api', 'xpert-webapp']
    )
    for (const [i, image] of plan.matrix.include.entries()) {
      assert.equal(image.baseVersion, i === 0 ? '1.11.1' : '1.1.1')
      assert.equal(image.versioned, false)
      assert.equal(image.stable, false)
      assert.equal(image.target, channel === 'main' ? 'production' : 'candidate')
      assert.deepEqual(image.changesets, ['.changeset/downstream.md'])
      assertUnversionedTags(image, channel, f.after)
    }
  }
  assert.throws(() => f.plan(f.before, f.after, 'push', 'refs/heads/main', f.main), /consume all pending/)
})

test('a later main tip uses only the version baseline actually merged into the source SHA', (t) => {
  const f = mainSyncFixture(t)
  f.git('checkout', '--detach', f.main)
  f.version(api, '1.12.0')
  const laterMain = f.commit()
  const [image] = f.plan(f.before, f.after, 'push', 'refs/heads/develop', laterMain).matrix.include
  assert.equal(image.baseVersion, '1.11.1')
})

test('an unmerged main version cannot justify a local version increase', (t) => {
  const f = mainSyncFixture(t)
  f.git('checkout', '--detach', f.before)
  f.version(api, '1.11.0')
  assert.throws(() => f.plan(f.before, f.commit(), 'push', 'refs/heads/develop', f.main), /consume all pending/)
})

test('versions differing from merged main still require complete Changeset consumption', (t) => {
  const f = mainSyncFixture(t)
  f.version(api, '1.12.0')
  const after = f.commit()
  assert.throws(() => f.plan(f.before, after, 'push', 'refs/heads/develop', f.main), /consume all pending/)
  assert.throws(() => f.plan(f.after, after, 'push', 'refs/heads/develop', f.main), /consume all pending/)
})

test('syncs without remaining application notes validate source but cannot publish', (t) => {
  const f = mainSyncFixture(t)
  f.remove('downstream')
  const plan = f.plan(f.before, f.commit(), 'push', 'refs/heads/develop', f.main)
  assert.equal(plan.publish, false)
  assert.equal(plan.validate, true)
  assert.deepEqual(plan.matrix.include, [])
  assert.ok(plan.validationMatrix.include.every((image) => !image.publish))
})

test('main synchronization keeps shared-package declaration and consumption checks', (t) => {
  const f = mainSyncFixture(t)
  f.note('undeclared-shared', [contracts])
  assert.throws(
    () => f.plan(f.before, f.commit(), 'push', 'refs/heads/develop', f.main),
    /Missing application image release declarations/
  )
  f.remove('undeclared-shared')
  f.write('packages/contracts/package.json', JSON.stringify({ name: contracts, version: '1.2.0' }))
  assert.throws(
    () => f.plan(f.before, f.commit(), 'push', 'refs/heads/develop', f.main),
    /consume an application Changeset/
  )
})

test('main syncs do not make old notes fresh for later documentation-only pushes', (t) => {
  const f = mainSyncFixture(t)
  f.write('README.md', 'Documentation after synchronization')
  const plan = f.plan(f.after, f.commit(), 'push', 'refs/heads/develop', f.main)
  assert.equal(plan.publish, false)
  assert.equal(plan.validate, false)
  assert.throws(() => f.plan(f.before, f.after, 'push', 'refs/heads/develop', 'main'), /Exact main commit SHA/)
})

test('upstream main baselines require explicit downstream candidate retention', (t) => {
  const f = mainSyncFixture(t)
  assert.throws(
    () =>
      releasePlan({
        cwd: f.cwd,
        before: f.before,
        after: f.after,
        event: 'push',
        ref: 'refs/heads/main',
        upstreamMainSha: f.main
      }),
    /Upstream main baselines require candidate retention/
  )
})

test('upstream CI validates the declared develop candidate and publishes all production images on main', (t) => {
  const f = fixture(t)
  f.note('api')
  const after = f.commit()
  for (const branch of ['develop', 'main']) {
    const output = execFileSync(process.execPath, [fileURLToPath(new URL('./release-plan.mjs', import.meta.url))], {
      cwd: f.cwd,
      encoding: 'utf8',
      env: {
        ...process.env,
        IMAGE_RELEASE_BEFORE: f.initial,
        IMAGE_RELEASE_AFTER: after,
        IMAGE_RELEASE_MAIN: f.initial,
        IMAGE_RELEASE_EVENT: 'push',
        IMAGE_RELEASE_REF: `refs/heads/${branch}`,
        GITHUB_OUTPUT: ''
      }
    })
    const plan = JSON.parse(output)
    assert.equal(plan.validate, true)
    assert.equal(plan.publish, branch === 'main')
    assert.deepEqual(
      plan.validationMatrix.include.map((image) => image.image_name),
      branch === 'main' ? ['xpert-api', 'xpert-webapp', 'xpert-nsjail-runner'] : ['xpert-api']
    )
    assert.equal(plan.validationMatrix.include[0].target, branch === 'main' ? 'production' : 'candidate')
    assert.equal(plan.validationMatrix.include[0].publish, branch === 'main')
  }
})

test('an API Changeset selects only API and publishes candidate/version/SHA tags', (t) => {
  const f = fixture(t)
  f.note('api', [api.name], 'minor')
  const after = f.commit(),
    plan = f.plan(f.initial, after)
  assert.equal(plan.publish, true)
  assert.equal(plan.matrix.include.length, 1)
  const [image] = plan.matrix.include
  assert.equal(image.image_name, 'xpert-api')
  assert.equal(image.target, 'candidate')
  assert.equal(image.version, `1.1.0-candidate.develop.${after.slice(0, 12)}`)
  assertUnversionedTags(image, 'develop', after)
})
test('Web and NsJail Changesets select their own images; NsJail has no Docker target', (t) => {
  const f = fixture(t)
  f.note('web', [web.name])
  const before = f.commit()
  assert.deepEqual(
    f.plan(f.initial, before).matrix.include.map((image) => image.image_name),
    ['xpert-webapp']
  )
  f.note('jail', [jail.name])
  const [image] = f.plan(before, f.commit()).matrix.include
  assert.equal(image.image_name, 'xpert-nsjail-runner')
  assert.equal(image.target, '')
})
test('bootstrapping private NsJail metadata requires a Changeset and produces a candidate', (t) => {
  const f = fixture(t, { legacy: true })
  f.version(jail, '0.1.0')
  const metadata = f.commit()
  assert.equal(f.plan(f.initial, metadata).build, false)
  f.note('jail', [jail.name])
  assert.equal(f.plan(metadata, f.commit()).matrix.include[0].baseVersion, '0.1.1')
})
test('Desktop, unrelated npm notes, docs and source-only edits do not publish application images', (t) => {
  const f = fixture(t)
  f.note('desktop', ['@xpert-ai/desktop'])
  f.note('other', ['@xpert-ai/unrelated-plugin'])
  f.write('apps/api/src/example.ts', 'export const value = 1')
  f.write('README.md', 'documentation')
  const plan = f.plan(f.initial, f.commit())
  assert.equal(plan.build, false)
  assert.equal(plan.publish, false)
  assert.deepEqual(plan.matrix.include, [])
})
test('old, edited and renamed notes never repeatedly request candidate images', (t) => {
  const f = fixture(t)
  f.note('api')
  const before = f.commit()
  f.write('README.md', 'next')
  const source = f.commit()
  assert.equal(f.plan(before, source).build, false)
  f.note('api', [api.name], 'minor')
  const edited = f.commit()
  assert.equal(f.plan(source, edited).build, false)
  f.remove('api')
  f.note('renamed', [api.name], 'minor')
  assert.equal(f.plan(edited, f.commit()).build, false)
})
test('an API source fix reuses its pending note and publishes a new SHA candidate', (t) => {
  const f = fixture(t)
  f.note('api', [api.name], 'minor')
  const before = f.commit()
  f.write(
    'packages/server-ai/package.json',
    JSON.stringify({ name: '@xpert-ai/server-ai', version: '1.0.0', dependencies: { dagre: '1.0.0' } })
  )
  const after = f.commit()
  const plan = f.plan(before, after)
  assert.equal(plan.publish, true)
  assert.deepEqual(
    plan.matrix.include.map((image) => image.image_name),
    ['xpert-api']
  )
  assert.equal(plan.matrix.include[0].version, `1.1.0-candidate.develop.${after.slice(0, 12)}`)
  assert.deepEqual(plan.matrix.include[0].changesets, ['.changeset/api.md'])
  assert.equal(plan.validationMatrix.include[0].publish, true)
})
test('pending notes authorize only the application affected by a source fix', (t) => {
  const f = fixture(t)
  f.note(
    'all',
    services.map((service) => service.name)
  )
  let before = f.commit()
  for (const [file, expected] of [
    ['apps/cloud/src/example.ts', 'xpert-webapp'],
    ['libs/template-installation/client.ts', 'xpert-webapp'],
    ['.deploy/nsjail-runner/runner.py', 'xpert-nsjail-runner'],
    ['.deploy/api/pnpm-lock.production.yaml', 'xpert-api'],
    ['tools/release/catalog-dependencies.mjs', 'xpert-api'],
    ['packages/server-ai/src/example.ts', 'xpert-api']
  ]) {
    f.write(file, 'fix')
    const after = f.commit()
    assert.deepEqual(
      f.plan(before, after).matrix.include.map((image) => image.image_name),
      [expected]
    )
    before = after
  }
})
test('shared source and common lock fixes rebuild their pending consumers', (t) => {
  const f = fixture(t)
  f.note(
    'all',
    services.map((service) => service.name)
  )
  let before = f.commit()
  for (const file of [
    'packages/contracts/src/example.ts',
    'packages/plugin-sdk/src/browser.ts',
    'pnpm-lock.yaml',
    '.deploy/api/entrypoint.prod.sh'
  ]) {
    f.write(file, 'fix')
    const after = f.commit()
    assert.deepEqual(
      f.plan(before, after).matrix.include.map((image) => image.image_name),
      ['xpert-api', 'xpert-webapp']
    )
    before = after
  }
})
test('source changes without a release note are validated on PRs and pushes but never published', (t) => {
  const f = fixture(t)
  f.write('apps/api/src/example.ts', 'fix')
  const after = f.commit()
  for (const event of ['push', 'pull_request']) {
    const plan = f.plan(f.initial, after, event)
    assert.equal(plan.publish, false)
    assert.equal(plan.validate, true)
    assert.deepEqual(plan.matrix.include, [])
    assert.deepEqual(
      plan.validationMatrix.include.map((image) => image.image_name),
      ['xpert-api']
    )
    assert.equal(plan.validationMatrix.include[0].publish, false)
    assert.equal(plan.validationMatrix.include[0].target, 'production')
  }
})
test('NsJail runtime edits, deletions and renames require an image declaration on PRs and release branches', (t) => {
  const f = fixture(t)
  f.write('.deploy/nsjail-runner/runner.py', 'original')
  let before = f.commit()
  for (const change of [
    () => f.write('.deploy/nsjail-runner/runner.py', 'protocol 3'),
    () => f.git('mv', '.deploy/nsjail-runner/runner.py', '.deploy/nsjail-runner/runtime.py'),
    () => f.git('rm', '.deploy/nsjail-runner/runtime.py'),
    () => f.write('.deploy/nsjail-runner/Dockerfile', 'changed rootfs')
  ]) {
    change()
    const after = f.commit()
    for (const [event, ref] of [
      ['pull_request', 'refs/pull/1/merge'],
      ['push', 'refs/heads/develop'],
      ['push', 'refs/heads/main']
    ])
      assert.throws(
        () => f.plan(before, after, event, ref),
        /nsjail-runner: add an application Changeset for changed image runtime inputs/
      )
    before = after
  }
})

test('a new NsJail declaration publishes production aliases and a pending note covers later fixes', (t) => {
  const f = fixture(t)
  f.write('.deploy/nsjail-runner/runner.py', 'protocol 3')
  f.note('nsjail', [jail.name])
  const candidate = f.commit()
  const image = f
    .plan(f.initial, candidate, 'push', 'refs/heads/main')
    .matrix.include.find((entry) => entry.name === jail.name)
  assert.equal(image.image_name, 'xpert-nsjail-runner')
  assert.equal(image.health_check, '.deploy/nsjail-runner/check-image.cjs')
  assertUnversionedTags(image, 'main', candidate)
  f.write('.deploy/nsjail-runner/runner.py', 'protocol 3 repair')
  const repaired = f.plan(candidate, f.commit(), 'push', 'refs/heads/main')
  assert.equal(repaired.validationMatrix.include[0].publish, true)
  assert.deepEqual(repaired.matrix.include.find((entry) => entry.name === jail.name).changesets, [
    '.changeset/nsjail.md'
  ])
})

test('NsJail docs and unit tests do not require a release, and API/Web-only consumers stay independent', (t) => {
  const f = fixture(t)
  f.write('.deploy/nsjail-runner/README.md', 'documentation')
  f.write('.deploy/nsjail-runner/test_runner.py', 'unit test')
  const tests = f.commit()
  assert.equal(f.plan(f.initial, tests).publish, false)
  f.write('.deploy/nsjail-runner/runner.py', 'protocol 3')
  const after = f.commit()
  const plan = releasePlan({
    cwd: f.cwd,
    before: tests,
    after,
    event: 'push',
    ref: 'refs/heads/main',
    applicationNames: [api.name, web.name]
  })
  assert.equal(plan.publish, true)
  assert.deepEqual(
    plan.matrix.include.map((entry) => entry.name),
    [api.name, web.name]
  )
})

test('a pending-note repair publishes main aliases only after its PR merges', (t) => {
  const f = fixture(t)
  f.note('api')
  const before = f.commit()
  f.write('.deploy/api/Dockerfile', 'fix')
  const after = f.commit()
  for (const event of ['push', 'pull_request']) {
    const plan = f.plan(before, after, event, 'refs/heads/main')
    assert.equal(plan.matrix.include[0].stable, false)
    assert.equal(tags(plan.matrix.include[0]).includes('latest'), event === 'push')
    assert.equal(plan.validationMatrix.include[0].publish, event === 'push')
  }
})
test('docs, desktop and changeset-only edits do not rebuild pending application images', (t) => {
  const f = fixture(t)
  f.note('api')
  const before = f.commit()
  f.write('docs/fix.md', 'explanation')
  f.write('.deploy/api/README.md', 'explanation')
  f.write('apps/desktop/src/example.ts', 'fix')
  const plan = f.plan(before, f.commit())
  assert.equal(plan.validate, false)
  assert.equal(plan.publish, false)
})
test('deleted source and renamed files still validate affected applications', (t) => {
  const f = fixture(t)
  f.note('api')
  f.write('apps/api/src/example.ts', 'original')
  const before = f.commit()
  f.git('mv', 'apps/api/src/example.ts', 'packages/server-ai/example.ts')
  const moved = f.commit()
  assert.equal(f.plan(before, moved).publish, true)
  f.git('rm', 'packages/server-ai/example.ts')
  assert.equal(f.plan(moved, f.commit()).publish, true)
})
test('pipeline changes validate all applications, but publish only declared candidates', (t) => {
  const f = fixture(t)
  f.note('api')
  const before = f.commit()
  f.write('.github/workflows/docker-publish.yml', 'fix')
  const plan = f.plan(before, f.commit())
  assert.equal(plan.validationMatrix.include.length, 3)
  assert.deepEqual(
    plan.matrix.include.map((image) => image.image_name),
    ['xpert-api']
  )
})
test('reusable image build changes still validate all applications', (t) => {
  const f = fixture(t)
  const before = f.initial
  f.write('.github/workflows/build-application-images.yml', 'fix')
  const plan = f.plan(before, f.commit())
  assert.equal(plan.validationMatrix.include.length, 3)
  assert.equal(plan.publish, false)
})
test('highest pending bump determines a newly requested candidate version', (t) => {
  const f = fixture(t)
  f.note('minor', [web.name], 'minor')
  const before = f.commit()
  f.note('patch', [web.name])
  assert.equal(f.plan(before, f.commit()).matrix.include[0].baseVersion, '1.1.0')
})
test('a documentation-only main push publishes every production image without a Changeset', (t) => {
  const f = fixture(t)
  f.write('README.md', 'documentation only')
  const after = f.commit()
  const plan = f.plan(f.initial, after, 'push', 'refs/heads/main')
  assert.equal(plan.publish, true)
  assert.deepEqual(
    plan.matrix.include.map((image) => [image.image_name, image.target]),
    [
      ['xpert-api', 'production'],
      ['xpert-webapp', 'production'],
      ['xpert-nsjail-runner', '']
    ]
  )
  assert.deepEqual(
    plan.validationMatrix.include,
    plan.matrix.include.map((image) => ({ ...image, publish: true }))
  )
  for (const image of plan.matrix.include) {
    assertUnversionedTags(image, 'main', after)
    assert.deepEqual(image.changesets, [])
  }
})
test('only consumed notes and matching versions on main produce stable images', (t) => {
  const f = fixture(t)
  f.note(
    'release',
    services.map((service) => service.name)
  )
  const before = f.commit()
  f.remove('release')
  for (const service of services) f.version(service, '1.0.1')
  const after = f.commit(),
    images = f.plan(before, after, 'push', 'refs/heads/main').matrix.include
  assert.equal(images.length, 3)
  for (const image of images) {
    assert.equal(image.version, '1.0.1')
    assert.equal(image.stable, true)
    assert.deepEqual(tags(image), ['1.0.1', `sha-${after}`, 'main', 'latest'])
  }
  assert.equal(images[0].target, 'production')
  assert.ok(f.plan(before, after).matrix.include.every((image) => !image.stable))
  assert.equal(f.plan(before, after, 'pull_request', 'refs/pull/1/merge').publish, false)
})
test('wrong version bumps and unconsumed notes fail before any image publication', (t) => {
  const f = fixture(t)
  f.note('api')
  const before = f.commit()
  f.version(api, '1.0.1')
  assert.throws(() => f.plan(before, f.commit()), /consume all pending/)
  f.remove('api')
  f.version(api, '2.0.0')
  assert.throws(() => f.plan(before, f.commit()), /requested bump/)
})
test('the default policy rejects partial consumption even when the consumed bump matches', (t) => {
  const f = fixture(t)
  f.note('upstream', [api.name], 'minor')
  f.note('downstream', [api.name])
  const before = f.commit()
  f.remove('upstream')
  f.version(api, '1.1.0')
  assert.throws(() => f.plan(before, f.commit()), /consume all pending/)
})
test('retained notes produce candidates until a complete release consumes them', (t) => {
  const f = fixture(t, { retainedChangesetPolicy: 'candidate', applicationNames: [api.name, web.name] })
  f.note('downstream', [api.name, web.name])
  f.note('upstream', [api.name, web.name, contracts], 'minor')
  const before = f.commit()
  f.remove('upstream')
  f.version(api, '1.1.0')
  f.version(web, '1.1.0')
  f.write('packages/contracts/package.json', JSON.stringify({ name: contracts, version: '1.1.0' }))
  const synced = f.commit()

  for (const [event, ref, channel] of [
    ['push', 'refs/heads/develop', 'develop'],
    ['push', 'refs/heads/main', 'main'],
    ['pull_request', 'refs/pull/1/merge', 'pr']
  ]) {
    const plan = f.plan(before, synced, event, ref)
    assert.equal(plan.publish, event === 'push')
    assert.deepEqual(
      plan.matrix.include.map((image) => image.image_name),
      ['xpert-api', 'xpert-webapp']
    )
    for (const image of plan.matrix.include) {
      assert.equal(image.baseVersion, '1.1.1')
      assert.equal(image.versioned, true)
      assert.equal(image.stable, false)
      assert.equal(image.target, channel === 'main' ? 'production' : 'candidate')
      assert.deepEqual(image.changesets, ['.changeset/upstream.md'])
      assertUnversionedTags(image, channel, synced)
    }
  }

  f.write('README.md', 'A source-only push after synchronization')
  const next = f.commit()
  assert.equal(f.plan(synced, next).build, false)
  f.remove('downstream')
  f.version(api, '1.1.1')
  f.version(web, '1.1.1')
  const released = f.commit()
  const plan = f.plan(next, released, 'push', 'refs/heads/main')
  assert.equal(plan.matrix.include.length, 2)
  for (const image of plan.matrix.include) {
    assert.equal(image.stable, true)
    assert.equal(image.target, 'production')
    assert.deepEqual(tags(image), ['1.1.1', `sha-${released}`, 'main', 'latest'])
  }
})
test('retained bumps cannot justify an incorrect version increase', (t) => {
  const f = fixture(t, { retainedChangesetPolicy: 'candidate', applicationNames: [api.name, web.name] })
  f.note('retained-major', [api.name], 'major')
  f.note('consumed-patch', [api.name])
  const before = f.commit()
  f.remove('consumed-patch')
  f.version(api, '2.0.0')
  assert.throws(() => f.plan(before, f.commit()), /version must match its requested bump/)
  f.version(api, '1.0.1')
  const [image] = f.plan(before, f.commit()).matrix.include
  assert.equal(image.baseVersion, '2.0.0')
  assert.equal(image.stable, false)
})
test('candidate retention still requires consuming an application note before a version increase', (t) => {
  const f = fixture(t, { retainedChangesetPolicy: 'candidate', applicationNames: [api.name, web.name] })
  f.note('retained', [api.name])
  const before = f.commit()
  f.version(api, '1.0.1')
  assert.throws(() => f.plan(before, f.commit()), /consume all pending/)
})
test('fresh notes beside consumed notes also prevent stable promotion under candidate retention', (t) => {
  const f = fixture(t, { retainedChangesetPolicy: 'candidate', applicationNames: [api.name, web.name] })
  f.note('upstream', [api.name], 'minor')
  const before = f.commit()
  f.remove('upstream')
  f.version(api, '1.1.0')
  // Distinct release text keeps Git from treating this new note as a rename.
  f.write(
    '.changeset/downstream-new.md',
    `---\n'${api.name}': patch\n---\nFix downstream API configuration after synchronization.\n`
  )
  const after = f.commit()
  const [image] = f.plan(before, after, 'push', 'refs/heads/main').matrix.include
  assert.equal(image.baseVersion, '1.1.1')
  assert.equal(image.stable, false)
  assertUnversionedTags(image, 'main', after)
  assert.deepEqual(image.changesets, ['.changeset/upstream.md', '.changeset/downstream-new.md'])
})
test('application selection scopes validation while the default still checks NsJail', (t) => {
  const f = fixture(t)
  f.note('nsjail', [jail.name])
  const before = f.commit()
  f.remove('nsjail')
  f.version(jail, '2.0.0')
  const after = f.commit()
  assert.throws(() => f.plan(before, after), /version must match its requested bump/)
  const options = { cwd: f.cwd, before, after, event: 'push', ref: 'refs/heads/develop' }
  assert.equal(releasePlan({ ...options, applicationNames: [api.name, web.name] }).build, false)
  assert.throws(
    () => releasePlan({ ...options, applicationNames: ['unknown'] }),
    /Unsupported application image selection/
  )
})
test('application selection scopes shared-package coverage and still enforces selected consumers', (t) => {
  const f = fixture(t)
  f.note('shared', [contracts])
  const options = {
    cwd: f.cwd,
    before: f.initial,
    event: 'push',
    ref: 'refs/heads/develop',
    applicationNames: [api.name]
  }
  assert.throws(
    () => releasePlan({ ...options, after: f.commit() }),
    /Missing application image release declarations:[\s\S]*@xpert-ai\/xpert-api/
  )
  f.note('api', [api.name])
  const after = f.commit()
  assert.throws(() => f.plan(f.initial, after), /@xpert-ai\/xpert-ui/)
  const plan = releasePlan({ ...options, after })
  assert.equal(plan.publish, true)
  assert.deepEqual(
    plan.matrix.include.map((image) => image.image_name),
    ['xpert-api']
  )
})
test('a version bump without a previously landed application note cannot publish', (t) => {
  const f = fixture(t)
  f.version(api, '1.0.1')
  const bumped = f.commit()
  assert.equal(f.plan(f.initial, bumped).build, false)
  f.note('api')
  assert.throws(() => f.plan(f.initial, f.commit()), /before consuming/)
})
test('the default policy does not accept versioning evidence hidden inside an aggregated sync', (t) => {
  const f = fixture(t)
  f.note('upstream', [api.name], 'minor')
  f.commit()
  f.remove('upstream')
  f.version(api, '1.1.0')
  f.commit()
  f.note('downstream')
  assert.throws(() => f.plan(f.initial, f.commit(), 'push', 'refs/heads/main'), /before consuming/)
})
test('PR checks require a NsJail declaration when a Changeset releases Sandbox Runtime', (t) => {
  const f = fixture(t)
  const suite = '@xpert-ai/sandbox-runtime'
  const prPlan = (head) => f.plan(f.initial, head, 'pull_request', 'refs/pull/1/merge')
  f.note('suite', [suite])
  const incomplete = f.commit()
  assert.throws(
    () => prPlan(incomplete),
    /@xpert-ai\/nsjail-runner: add an application Changeset for @xpert-ai\/sandbox-runtime/
  )

  f.note('suite', [suite, jail.name])
  const plan = prPlan(f.commit())
  assert.deepEqual(
    plan.validationMatrix.include.map((image) => image.name),
    [jail.name]
  )
  assert.equal(plan.publish, false)
})

test('new shared contracts notes require explicit API and Web image declarations', (t) => {
  const f = fixture(t)
  f.note('shared', [contracts])
  assert.throws(() => f.plan(f.initial, f.commit()), /Missing application image release declarations/)
  f.note('api')
  assert.throws(() => f.plan(f.initial, f.commit()), /@xpert-ai\/xpert-ui/)
  f.note('web', [web.name])
  assert.deepEqual(
    f.plan(f.initial, f.commit()).matrix.include.map((image) => image.image_name),
    ['xpert-api', 'xpert-webapp']
  )
})
test('server-ai requires API only; old pending shared notes do not affect unrelated pushes', (t) => {
  const f = fixture(t)
  f.note('shared', ['@xpert-ai/server-ai'])
  assert.throws(() => f.plan(f.initial, f.commit()), /@xpert-ai\/xpert-api/)
  f.note('api')
  const before = f.commit()
  assert.equal(f.plan(f.initial, before).matrix.include.length, 1)
  f.note('desktop', ['@xpert-ai/desktop'])
  assert.equal(f.plan(before, f.commit()).build, false)
})
test('consuming a shared release requires consuming application notes, not just requesting a new candidate', (t) => {
  const f = fixture(t)
  f.note('shared', [contracts])
  const before = f.commit()
  f.remove('shared')
  f.write('packages/contracts/package.json', JSON.stringify({ name: contracts, version: '1.0.1' }))
  f.note('apps', [api.name, web.name])
  assert.throws(() => f.plan(before, f.commit(), 'push', 'refs/heads/main'), /consume an application Changeset/)
})
test('matching application and shared releases pass the stable coverage check', (t) => {
  const f = fixture(t)
  f.note('shared', [contracts, api.name, web.name])
  const before = f.commit()
  f.remove('shared')
  f.write('packages/contracts/package.json', JSON.stringify({ name: contracts, version: '1.0.1' }))
  f.version(api, '1.0.1')
  f.version(web, '1.0.1')
  const after = f.commit()
  const images = f.plan(before, after, 'push', 'refs/heads/main').matrix.include
  assert.deepEqual(
    images.filter((image) => image.stable).map((image) => image.name),
    [api.name, web.name]
  )
  assertUnversionedTags(
    images.find((image) => image.name === jail.name),
    'main',
    after
  )
})
test('PR uses merge base and never grants publishing permissions', (t) => {
  const f = fixture(t)
  f.note('base', [api.name], 'major')
  const base = f.commit()
  f.git('checkout', '--detach', f.initial)
  f.note('web', [web.name])
  const plan = f.plan(base, f.commit(), 'pull_request', 'refs/pull/1/merge')
  assert.equal(plan.publish, false)
  assert.equal(plan.matrix.include.length, 1)
  assert.equal(plan.matrix.include[0].baseVersion, '1.0.1')
})
test('tags, missing baselines, manual events and invalid version strings cannot release images', (t) => {
  const f = fixture(t)
  assert.equal(f.plan('0'.repeat(40), f.initial).build, false)
  assert.equal(f.plan(f.initial, f.initial, 'push', 'refs/tags/contracts@3.0.0').build, false)
  assert.throws(() => f.plan(f.initial, f.initial, 'workflow_dispatch'), /Unsupported/)
  assert.throws(() => f.plan('develop', f.initial), /Exact commit/)
  f.version(api, '1.0.0+metadata')
  assert.throws(() => f.plan(f.initial, f.commit()), /Invalid version/)
})

function fixedFixture(t) {
  const f = fixture(t)
  f.version(web, '1.4.0')
  f.note('pending', [api.name, web.name], 'minor')
  const before = f.commit()
  f.write(
    '.changeset/config.json',
    JSON.stringify({
      privatePackages: { version: true },
      fixed: [[api.name, web.name]]
    })
  )
  f.version(api, '1.4.0')
  f.note('alignment', [api.name, web.name], 'minor')
  return { ...f, before }
}

test('new fixed groups align to the existing maximum without authorizing stable images', (t) => {
  const f = fixedFixture(t)
  const after = f.commit()
  for (const ref of ['refs/heads/develop', 'refs/heads/main']) {
    const plan = f.plan(f.before, after, 'push', ref)
    const aligned = plan.matrix.include.filter((image) => image.changesets.length)
    assert.equal(aligned.length, 2)
    for (const image of aligned) {
      assert.equal(image.baseVersion, '1.5.0')
      assert.equal(image.versioned, false)
      assert.equal(image.stable, false)
    }
  }
})

test('alignment cannot silently delete pending notes or invent a higher baseline', (t) => {
  const f = fixedFixture(t)
  f.remove('pending')
  assert.throws(() => f.plan(f.before, f.commit()), /version must match/)
  f.note('pending', [api.name, web.name], 'minor')
  f.version(api, '1.5.0')
  f.version(web, '1.5.0')
  assert.throws(() => f.plan(f.before, f.commit()), /consume all pending/)
})

test('fixed versions apply the highest group bump while requiring application notes', (t) => {
  const f = fixedFixture(t)
  f.commit()
  f.note('breaking', [web.name], 'major')
  const before = f.commit()
  f.remove('pending')
  f.remove('alignment')
  f.remove('breaking')
  f.version(api, '2.0.0')
  f.version(web, '2.0.0')
  const after = f.commit()
  const plan = f.plan(before, after, 'push', 'refs/heads/main')
  assert.deepEqual(
    plan.matrix.include.filter((image) => image.stable).map((image) => image.version),
    ['2.0.0', '2.0.0']
  )
})

test('fixed groups reject partial versioning and incomplete note consumption', (t) => {
  const f = fixedFixture(t)
  const before = f.commit()
  f.remove('pending')
  f.remove('alignment')
  f.version(api, '1.5.0')
  assert.throws(() => f.plan(before, f.commit()), /must use the same version/)
  f.version(web, '1.5.0')
  f.note('pending', [api.name, web.name], 'minor')
  assert.throws(() => f.plan(before, f.commit()), /consume all pending/)
})

test('one outgoing batch can merge a published main baseline and introduce a fixed group', (t) => {
  const f = mainSyncFixture(t)
  f.write(
    '.changeset/config.json',
    JSON.stringify({
      privatePackages: { version: true },
      fixed: [[api.name, web.name]]
    })
  )
  f.version(web, '1.11.0')
  f.note('align', [api.name, web.name], 'minor')
  const after = f.commit()
  const plan = f.plan(f.before, after, 'push', 'refs/heads/develop', f.main)
  assert.equal(plan.matrix.include.length, 2)
  assert.ok(plan.matrix.include.every((image) => image.baseVersion === '1.12.0' && !image.stable && !image.versioned))
  assert.throws(() => f.plan(f.before, after), /consume all pending/)
  assert.throws(() => f.plan(f.before, after, 'push', 'refs/heads/main', f.main), /consume all pending/)
  f.remove('downstream')
  assert.throws(() => f.plan(f.before, f.commit(), 'push', 'refs/heads/develop', f.main), /version must match/)
})

test('batched alignment preserves notes consumed only by the newly merged main ancestor', (t) => {
  const f = fixture(t)
  f.note('published', [api.name, web.name])
  const fork = f.commit()
  f.remove('published')
  f.version(api, '1.0.1')
  f.version(web, '1.0.1')
  const main = f.commit()
  f.git('checkout', '--detach', fork)
  f.note('downstream', [api.name, web.name])
  const before = f.commit()
  f.git(
    '-c',
    'core.hooksPath=/dev/null',
    '-c',
    'user.name=Release tests',
    '-c',
    'user.email=test@example.invalid',
    'merge',
    '--no-ff',
    '-qm',
    'Sync main',
    main
  )
  f.write(
    '.changeset/config.json',
    JSON.stringify({
      privatePackages: { version: true },
      fixed: [[api.name, web.name]]
    })
  )
  f.note('align', [api.name, web.name], 'minor')
  const plan = f.plan(before, f.commit(), 'push', 'refs/heads/develop', main)
  assert.ok(plan.matrix.include.every((image) => image.baseVersion === '1.1.0' && !image.stable))
})
