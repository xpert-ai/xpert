import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

const toolsRequire = createRequire(new URL('./release-tools/package.json', import.meta.url))
const parseRequire = createRequire(toolsRequire.resolve('@changesets/parse'))
const { load } = parseRequire('js-yaml')
const workflow = (name) => load(readFileSync(new URL(`../../.github/workflows/${name}.yml`, import.meta.url), 'utf8'))
const { jobs } = workflow('docker-publish')
const imageBuild = workflow('build-application-images').jobs.build

test('planning pins main from the fetched repository history', () => {
  const checkout = jobs.prepare.steps.find((step) => step.uses === 'actions/checkout@v4')
  assert.equal(checkout.with['fetch-depth'], 0)
  const plan = jobs.prepare.steps.find((step) => step.id === 'plan')
  assert.match(plan.run, /git rev-parse refs\/remotes\/origin\/main/)
  assert.match(
    plan.run,
    /IMAGE_RELEASE_MAIN="\$image_release_main_sha" node \.deploy\/application-images\/release-plan\.mjs/
  )
})

test('image builds wait for dependency checks of the exact planned source SHA', () => {
  assert.deepEqual(jobs.build.needs, ['prepare', 'validate-api', 'validate-web'])
  for (const [job, name] of [
    ['validate-api', 'api-runtime-dependencies'],
    ['validate-web', 'webapp-dependencies']
  ]) {
    assert.equal(jobs[job].uses, `./.github/workflows/${name}.yml`)
    assert.equal(jobs[job].with.sha, '${{ needs.prepare.outputs.sha }}')
    const called = workflow(name)
    assert.deepEqual(Object.keys(called.on), ['workflow_call'])
    assert.equal(called.jobs.validate.steps[0].with.ref, '${{ inputs.sha }}')
    assert.ok(!called.jobs['image-health'], 'Heavy image checks must run only once in the caller')
    assert.match(
      jobs.build.if,
      new RegExp(`needs\\.${job}\\.result == 'success' \\|\\| needs\\.${job}\\.result == 'skipped'`)
    )
  }
})

test('PR and develop builds use the read-only caller and only main can write registry caches', () => {
  for (const name of ['build', 'build-check']) {
    const caller = jobs[name]
    assert.equal(caller.uses, './.github/workflows/build-application-images.yml')
    assert.equal(caller.with.sha, '${{ needs.prepare.outputs.sha }}')
    assert.equal(caller.with.matrix, '${{ needs.prepare.outputs.validation_matrix }}')
    assert.equal(caller.secrets, undefined)
  }
  const runs = (job, event, ref) =>
    runInNewContext(
      job.if
        .trim()
        .slice(3, -2)
        .replaceAll(/needs\.validate-(api|web)/g, "needs['validate-$1']"),
      {
        github: { event_name: event, ref },
        always: () => true,
        cancelled: () => false,
        needs: {
          prepare: { result: 'success', outputs: { validate: 'true' } },
          'validate-api': { result: 'success' },
          'validate-web': { result: 'skipped' }
        }
      }
    )
  for (const [event, ref, writes] of [
    ['pull_request', 'refs/pull/1/merge', false],
    ['push', 'refs/heads/develop', false],
    ['push', 'refs/heads/main', true]
  ]) {
    assert.equal(runs(jobs.build, event, ref), writes)
    assert.equal(runs(jobs['build-check'], event, ref), !writes)
  }
  assert.equal(jobs.build.permissions.packages, 'write')
  assert.equal(jobs.build.with['write-cache'], true)
  assert.deepEqual(jobs['build-check'].permissions, { contents: 'read' })
  assert.equal(jobs['build-check'].with['write-cache'], false)
  const login = imageBuild.steps.find((step) => step.uses === 'docker/login-action@v3')
  assert.match(login.if, /inputs.write-cache && github.event_name == 'push'/)
  assert.match(login.if, /github.ref == 'refs\/heads\/main'/)
  assert.equal(login.with.registry, 'ghcr.io')
  assert.equal(login.with.password, '${{ secrets.GITHUB_TOKEN }}')
  assert.ok(!JSON.stringify(imageBuild).includes('secrets.DOCKERHUB_TOKEN'))
  assert.ok(!JSON.stringify(imageBuild).includes('secrets.ACR_PASSWORD'))
})

test('registry caches are isolated by repository, image, architecture and trusted branch', () => {
  const build = imageBuild.steps.find((step) => step.uses === 'docker/build-push-action@v6')
  for (const direction of ['cache-from', 'cache-to']) {
    assert.match(build.with[direction], /ghcr.io\/\{0\}-buildcache:\{1\}-linux-amd64-/)
    assert.match(build.with[direction], /github.repository, matrix.image_name/)
  }
  assert.match(build.with['cache-from'], /linux-amd64-main/)
  assert.doesNotMatch(build.with['cache-from'], /inputs.write-cache|develop|head_ref|secrets\./)
  assert.match(build.with['cache-to'], /inputs.write-cache &&/)
  assert.match(build.with['cache-to'], /github.ref == 'refs\/heads\/main'/)
  assert.match(build.with['cache-to'], /github.ref_name/)
  assert.match(build.with['cache-to'], /mode=max/)
  const format = (value, ...args) => value.replace(/\{(\d+)\}/g, (_, index) => args[index])
  for (const [event, ref, writeCache, writes] of [
    ['pull_request', 'refs/pull/1/merge', false, false],
    ['pull_request', 'refs/pull/1/merge', true, false],
    ['push', 'refs/heads/develop', false, false],
    ['push', 'refs/heads/main', true, true]
  ]) {
    const context = {
      format,
      github: { repository: 'xpert-ai/xpert', event_name: event, ref, ref_name: 'main' },
      matrix: { image_name: 'xpert-api' },
      inputs: { 'write-cache': writeCache }
    }
    const evaluate = (value) =>
      runInNewContext(value.slice(3, -2).replaceAll('inputs.write-cache', "inputs['write-cache']"), context)
    assert.equal(
      evaluate(build.with['cache-from']),
      'type=registry,ref=ghcr.io/xpert-ai/xpert-buildcache:xpert-api-linux-amd64-main'
    )
    assert.equal(Boolean(evaluate(build.with['cache-to'])), writes)
  }
})

test('image artifacts are exported only after health checks, without publishing application tags', () => {
  const steps = imageBuild.steps
  const build = steps.find((step) => step.uses === 'docker/build-push-action@v6')
  assert.equal(build.with.load, true)
  assert.equal(build.with.push, false)
  assert.equal(build.with.platforms, 'linux/amd64')
  assert.ok(!imageBuild.environment)
  const health = steps.findIndex((step) => step.run === 'node "$HEALTH_CHECK" "$LOCAL_IMAGE"')
  const save = steps.findIndex((step) => step.run?.includes('docker save'))
  const upload = steps.findIndex(
    (step) => step.uses === 'actions/upload-artifact@v4' && step.with.name.startsWith('verified-')
  )
  assert.ok(health > 0 && save > health && upload > save)
  assert.equal(steps[save].if, 'matrix.publish')
  assert.equal(steps[upload].if, 'matrix.publish')
})

test('publication requires every build to pass and loads the matching artifact without rebuilding', () => {
  assert.deepEqual(jobs.publish.needs, ['prepare', 'build'])
  assert.match(jobs.publish.if, /always\(\) && !cancelled\(\)/)
  assert.equal(jobs.publish.environment, 'production')
  assert.ok(!jobs.publish.steps.some((step) => step.uses === 'docker/build-push-action@v6'))
  assert.ok(jobs.publish.steps.some((step) => step.run?.startsWith('docker load ')))
  const upload = imageBuild.steps.find(
    (step) => step.uses === 'actions/upload-artifact@v4' && step.with.name.startsWith('verified-')
  )
  const download = jobs.publish.steps.find((step) => step.uses === 'actions/download-artifact@v4')
  assert.equal(download.with.name, upload.with.name.replace('inputs.sha', 'needs.prepare.outputs.sha'))
  assert.ok(!download.with.name.includes('run_attempt'), 'A publish-only retry must find the original artifact')
  const push = jobs.publish.steps.at(-1)
  assert.equal(push.run, 'node .deploy/application-images/publish-verified-image.mjs')
  assert.equal(push.env.IMAGE_SHA, '${{ needs.prepare.outputs.sha }}')
  assert.equal(imageBuild.steps[0].with.ref, '${{ inputs.sha }}')
  assert.equal(jobs.publish.steps[0].with.ref, '${{ needs.prepare.outputs.sha }}')
})

test('API failure diagnostics export only sanitized files and cannot authorize publication', () => {
  const health = imageBuild.steps.find((step) => step.id === 'health')
  const upload = imageBuild.steps.find(
    (step) => step.uses === 'actions/upload-artifact@v4' && step.with.name.startsWith('api-health-diagnostics-')
  )
  assert.equal(health.env.API_HEALTH_DIAGNOSTICS_DIR, '${{ runner.temp }}/api-health-diagnostics')
  assert.equal(upload.with['retention-days'], 7)
  assert.deepEqual(upload.with.path.trim().split('\n'), [
    '${{ runner.temp }}/api-health-diagnostics/*.log',
    '${{ runner.temp }}/api-health-diagnostics/containers.json'
  ])
  const evaluate = (failed, outcome, image) =>
    runInNewContext(upload.if, {
      failure: () => failed,
      steps: { health: { outcome } },
      matrix: { image_name: image }
    })
  assert.equal(evaluate(true, 'failure', 'xpert-api'), true)
  assert.equal(evaluate(false, 'success', 'xpert-api'), false)
  assert.equal(evaluate(true, 'skipped', 'xpert-api'), false)
  assert.equal(evaluate(true, 'failure', 'xpert-webapp'), false)
})

test('publication tolerates skipped optional validators but rejects failed or cancelled builds', () => {
  const evaluate = ({
    event = 'push',
    ref = 'refs/heads/main',
    prepare = 'success',
    build = 'success',
    publish = 'true',
    cancelled = false
  } = {}) =>
    runInNewContext(jobs.publish.if, {
      always: () => true,
      cancelled: () => cancelled,
      github: { event_name: event, ref },
      needs: { prepare: { result: prepare, outputs: { publish } }, build: { result: build } }
    })
  // An explicit status function prevents GitHub's implicit success() from
  // propagating skipped optional ancestors into this publication job.
  assert.equal(evaluate(), true)
  for (const build of ['failure', 'cancelled', 'skipped']) assert.equal(evaluate({ build }), false)
  assert.equal(evaluate({ prepare: 'failure' }), false)
  assert.equal(evaluate({ event: 'pull_request' }), false)
  assert.equal(evaluate({ ref: 'refs/heads/develop' }), false)
  assert.equal(evaluate({ publish: 'false' }), false)
  assert.equal(evaluate({ cancelled: true }), false)
})
