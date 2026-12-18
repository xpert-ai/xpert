import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const toolsRequire = createRequire(new URL('./release-tools/package.json', import.meta.url))
const parseRequire = createRequire(toolsRequire.resolve('@changesets/parse'))
const { load } = parseRequire('js-yaml')
const workflow = load(readFileSync(new URL('../../.github/workflows/desktop-release.yml', import.meta.url), 'utf8'))
const mirrorWorkflow = load(readFileSync(new URL('../../.github/workflows/desktop-oss.yml', import.meta.url), 'utf8'))

test('Desktop releases only start for merged PRs into main, including when develop is the source', () => {
  assert.deepEqual(Object.keys(workflow.on), ['pull_request'])
  assert.deepEqual(workflow.on.pull_request.branches, ['main'])
  assert.deepEqual(workflow.on.pull_request.types, ['closed'])
  assert.equal(
    workflow.jobs.prepare.if,
    "github.repository == 'xpert-ai/xpert' && github.event.pull_request.merged == true && github.ref == 'refs/heads/main'"
  )
  for (const file of ['.changeset/**', 'apps/desktop/package.json', '.github/workflows/desktop-release.yml']) {
    assert.ok(workflow.on.pull_request.paths.includes(file))
  }
})

test('planning, packaging and publishing use the landed revision from main', () => {
  const merged = '${{ github.event.pull_request.merge_commit_sha }}'
  for (const job of [workflow.jobs.prepare, workflow.jobs.build, workflow.jobs.release]) {
    assert.equal(job.steps.find((step) => step.uses === 'actions/checkout@v4').with.ref, merged)
  }
  const checkout = workflow.jobs.prepare.steps.find((step) => step.uses === 'actions/checkout@v4')
  assert.equal(checkout.with['fetch-depth'], 0)
  const plan = workflow.jobs.prepare.steps.find((step) => step.id === 'plan')
  assert.equal(plan.env.DESKTOP_RELEASE_BEFORE, '${{ github.event.pull_request.base.sha }}')
  assert.equal(plan.env.DESKTOP_RELEASE_AFTER, merged)
  assert.equal(plan.env.DESKTOP_RELEASE_EVENT, 'push')
  assert.equal(plan.env.DESKTOP_RELEASE_REF, '${{ github.ref }}')
  assert.match(plan.run, /git rev-parse refs\/remotes\/origin\/main/)
  assert.ok(plan.run.includes('git merge-base --is-ancestor "$DESKTOP_RELEASE_AFTER" "$desktop_release_main_sha"'))
  assert.match(plan.run, /DESKTOP_RELEASE_MAIN="\$desktop_release_main_sha" node \.deploy\/desktop\/build-plan\.mjs/)
})

test('only a stable Changesets plan can package, sign and publish installers', () => {
  assert.equal(workflow.jobs.build.needs, 'prepare')
  assert.equal(
    workflow.jobs.build.if,
    "needs.prepare.outputs.build == 'true' && needs.prepare.outputs.stable == 'true'"
  )
  assert.deepEqual(workflow.jobs.release.needs, ['prepare', 'build'])
  assert.equal(workflow.jobs.release.if, "needs.prepare.outputs.stable == 'true' && needs.build.result == 'success'")
  const packaging = workflow.jobs.build.steps.filter((step) => step.run === 'node .deploy/desktop/package.mjs')
  assert.equal(packaging.length, 1)
  assert.equal(packaging[0].env.CSC_FOR_PULL_REQUEST, 'true')
  assert.doesNotMatch(JSON.stringify(workflow.jobs.prepare), /secrets\./)
  assert.ok(workflow.jobs.release.steps.some((step) => step.run === 'node .deploy/desktop/release.mjs'))
})

test('packaging dependency tests run in the installed Desktop workspace before the build', () => {
  const command = 'node --test .deploy/desktop/installed/*.test.mjs'
  const prepareSteps = workflow.jobs.prepare.steps
  assert.ok(prepareSteps.some((step) => step.run === 'node --test .deploy/desktop/*.test.*'))
  assert.ok(!prepareSteps.some((step) => step.run?.includes(command)))
  const steps = workflow.jobs.build.steps
  const installIndex = steps.findIndex((step) => step.run?.includes('corepack pnpm install --frozen-lockfile'))
  const testIndex = steps.findIndex((step) => step.run === command)
  const buildIndex = steps.findIndex((step) => step.run === 'node .deploy/desktop/build.mjs')
  assert.ok(installIndex >= 0 && testIndex > installIndex && buildIndex > testIndex)
  assert.equal(steps[testIndex]['working-directory'], '.local/desktop-ci')
  assert.equal(steps[testIndex].if, undefined)
})

test('only a successful release with an OSS domain can dispatch the mirror', () => {
  const caller = workflow.jobs.mirror
  assert.equal(caller.uses, undefined)
  assert.deepEqual(caller.needs, ['prepare', 'release'])
  assert.equal(caller.if, "needs.release.result == 'success' && vars.BOSI_OSS_DOMAIN != ''")
  assert.deepEqual(caller.permissions, { actions: 'write' })
  assert.equal(caller.environment, undefined)
  assert.equal(caller.steps.length, 1)
  assert.deepEqual(caller.steps[0].env, {
    GH_TOKEN: '${{ github.token }}',
    BOSI_TAG: 'desktop-v${{ needs.prepare.outputs.version }}'
  })
  assert.equal(workflow.jobs.build.env.BOSI_OSS_DOMAIN, '${{ vars.BOSI_OSS_DOMAIN }}')
})

test('a PR deployment ref dispatches the exact tag on main and links only a confirmed run', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'desktop-mirror-'))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const script = workflow.jobs.mirror.steps[0].run
  // Run the workflow shell offline and capture the arguments passed to GitHub CLI.
  const mock = 'gh() { printf "%s\\n" "$@" >&2; echo "$RUN_ID"; return "$EXIT_CODE"; }'
  for (const [id, code] of [
    ['1234', 0],
    ['1234', 1],
    ['', 0],
    ['null', 0]
  ]) {
    const summary = join(directory, `summary-${id}-${code}`)
    const result = spawnSync('bash', ['-c', `${mock}\n${script}`], {
      encoding: 'utf8',
      env: {
        GITHUB_REF: 'refs/pull/1514/merge',
        GITHUB_REPOSITORY: 'xpert-ai/xpert',
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_STEP_SUMMARY: summary,
        BOSI_TAG: 'desktop-v0.6.2',
        RUN_ID: id,
        EXIT_CODE: String(code)
      }
    })
    const args = result.stderr.trim().split('\n')
    assert.deepEqual(args.slice(0, 3), ['api', '--method', 'POST'])
    assert.ok(args.includes('X-GitHub-Api-Version: 2026-03-10'))
    assert.ok(args.includes('repos/xpert-ai/xpert/actions/workflows/desktop-oss.yml/dispatches'))
    assert.deepEqual(
      args.filter((arg) => arg.includes('=')),
      ['ref=main', 'inputs[tag]=desktop-v0.6.2', 'inputs[benchmark]=false']
    )
    assert.ok(args.includes('.workflow_run_id'))
    if (id === '1234' && code === 0) {
      assert.equal(result.status, 0)
      assert.ok(readFileSync(summary, 'utf8').includes('https://github.com/xpert-ai/xpert/actions/runs/1234'))
    } else {
      assert.notEqual(result.status, 0)
      assert.equal(existsSync(summary), false)
    }
  }
})

test('only main-branch mirror uploads and finalization can assume the OSS role', () => {
  assert.deepEqual(Object.keys(mirrorWorkflow.on), ['workflow_dispatch'])
  assert.equal(mirrorWorkflow.on.workflow_dispatch.inputs.tag.required, true)
  assert.equal(mirrorWorkflow.env.BOSI_TAG, '${{ inputs.tag }}')
  assert.match(mirrorWorkflow.jobs.prepare.if, /github\.ref == 'refs\/heads\/main'/)
  assert.equal(mirrorWorkflow.permissions['id-token'], undefined)
  assert.equal(mirrorWorkflow.jobs.prepare.environment, undefined)
  for (const job of [mirrorWorkflow.jobs.upload, mirrorWorkflow.jobs.finalize]) {
    assert.equal(job.environment, 'bosi-oss')
    assert.equal(job.permissions['id-token'], 'write')
  }
})

test('OSS uploads receive independent credential budgets after fetching their verified files', () => {
  const { prepare, upload, finalize } = mirrorWorkflow.jobs
  assert.deepEqual(mirrorWorkflow.concurrency, { group: 'bosi-oss-publisher', queue: 'max' })
  assert.ok(Object.values(mirrorWorkflow.jobs).every((job) => !job.concurrency))
  assert.equal(upload.needs, 'prepare')
  assert.equal(upload.if, "needs.prepare.outputs.upload == 'true'")
  assert.equal(upload.strategy['max-parallel'], 3)
  assert.equal(upload.strategy['fail-fast'], false)
  assert.equal(upload.strategy.matrix, '${{ fromJSON(needs.prepare.outputs.matrix) }}')
  assert.equal(upload.env.BOSI_ASSET, '${{ matrix.asset }}')
  const snapshot = prepare.steps.find((step) => step.uses === 'actions/upload-artifact@v4')
  assert.equal(snapshot.with.overwrite, true)
  assert.equal(snapshot.with['retention-days'], 30)
  assert.doesNotMatch(snapshot.with.name, /run_attempt/)
  for (const job of [upload, finalize]) {
    const download = job.steps.find((step) => step.uses === 'actions/download-artifact@v4')
    assert.equal(download.with.name, snapshot.with.name)
    const fetchIndex = job.steps.findIndex((step) => step.run?.includes('stages.py fetch'))
    const authIndex = job.steps.findIndex((step) =>
      step.uses?.startsWith('aliyun/configure-aliyun-credentials-action@')
    )
    assert.ok(fetchIndex >= 0 && authIndex > fetchIndex)
    assert.equal(job.steps[authIndex].with['role-session-expiration'], 3600)
    assert.ok(job['timeout-minutes'] < 60)
    assert.ok(job.steps.some((step) => /stages\.py (upload|finalize)/.test(step.run)))
  }
  assert.match(upload.steps.at(-1).run, /--asset "\$BOSI_ASSET"/)
  assert.doesNotMatch(finalize.steps.find((step) => step.run?.includes('stages.py finalize')).run, /--asset/)
})

test('isolated benchmarks are opt-in manual runs with production snapshots retained', () => {
  assert.equal(mirrorWorkflow.on.workflow_dispatch.inputs.benchmark.type, 'boolean')
  assert.equal(mirrorWorkflow.on.workflow_dispatch.inputs.benchmark.default, false)
  assert.equal(mirrorWorkflow.env.BOSI_OSS_BENCHMARK, "${{ inputs.benchmark && 'true' || 'false' }}")
  const snapshot = mirrorWorkflow.jobs.prepare.steps.find((step) => step.uses === 'actions/upload-artifact@v4')
  assert.match(snapshot.with.path, /oss-production-before\.json/)
  const evidence = mirrorWorkflow.jobs.finalize.steps.find((step) => step.uses === 'actions/upload-artifact@v4')
  assert.equal(evidence.if, '${{ always() && inputs.benchmark }}')
  assert.match(evidence.with.path, /oss-benchmark-result\.json/)
})

test('the index waits for every upload, permits empty matrices, and never runs after failure or cancellation', () => {
  const { finalize } = mirrorWorkflow.jobs
  assert.deepEqual(finalize.needs, ['prepare', 'upload'])
  const condition = finalize.if.replace(/^\$\{\{\s*|\s*\}\}$/g, '')
  const canFinalize = new Function('needs', 'cancelled', `return (${condition})`)
  for (const prepareResult of ['success', 'failure', 'skipped', 'cancelled']) {
    for (const uploadResult of ['success', 'failure', 'skipped', 'cancelled']) {
      for (const hasUploads of ['true', 'false']) {
        for (const cancelled of [true, false]) {
          const expected =
            !cancelled &&
            prepareResult === 'success' &&
            (uploadResult === 'success' || (hasUploads === 'false' && uploadResult === 'skipped'))
          assert.equal(
            canFinalize(
              {
                prepare: { result: prepareResult, outputs: { upload: hasUploads } },
                upload: { result: uploadResult }
              },
              () => cancelled
            ),
            expected
          )
        }
      }
    }
  }
})

test('OSS behavior tests run after the merge and before any release decision', () => {
  const steps = workflow.jobs.prepare.steps
  const testIndex = steps.findIndex((step) => step.run?.includes('python -m unittest discover -s .deploy/desktop/oss'))
  const planIndex = steps.findIndex((step) => step.id === 'plan')
  assert.ok(testIndex >= 0 && planIndex > testIndex)
  assert.equal(steps[testIndex].if, undefined)
  assert.ok(workflow.on.pull_request.paths.includes('.deploy/desktop/**'))
  assert.ok(workflow.on.pull_request.paths.includes('.github/workflows/desktop-oss.yml'))
})
