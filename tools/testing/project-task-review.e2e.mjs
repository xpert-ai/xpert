import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import test from 'node:test'
import { build } from 'esbuild'
import { chromium, expect } from '@playwright/test'
import { startRemoteViewPreview } from '../remote-view-preview/preview-host.mjs'
import config from '../../packages/server-ai/src/xpert-project/remote-components/project-tasks/preview.config.mjs'

const root = resolve(import.meta.dirname, '../..')
const output = process.env.PROJECT_TASK_REVIEW_E2E_OUTPUT ?? resolve(tmpdir(), 'project-task-review-e2e')
const rendererBuild = await build({
  entryPoints: [resolve(root, 'packages/plugin-sdk/src/lib/view-extension/remote-component-html.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false
})
const renderers = await import(
  `data:text/javascript;base64,${Buffer.from(rendererBuild.outputFiles[0].contents).toString('base64')}`
)
execFileSync(process.execPath, [resolve(config.component.root, 'build.mjs'), '--check'], { cwd: root, stdio: 'pipe' })

const implementationId = '11111111-1111-4111-8111-111111111111'
const reviewId = '22222222-2222-4222-8222-222222222222'
const invocationId = '33333333-3333-4333-8333-333333333333'
const specificationDigest = `sha256:${'a'.repeat(64)}`
const evidence = [{ type: 'invocation_result', invocationId, revision: 3 }]

for (const scenario of [
  { name: 'execution-en', locale: 'en-US', mode: 'light', width: 1280, verdict: 'changes_required' },
  { name: 'execution-zh', locale: 'zh-Hans', mode: 'dark', width: 1280, verdict: 'pass' },
  { name: 'execution-narrow', locale: 'en-US', mode: 'light', width: 390, verdict: 'indeterminate' },
  { name: 'evidence-only', locale: 'en-US', mode: 'light', width: 1280, verdict: 'pass', evidenceOnly: true }
]) {
  test(`review details retain runtime success and show acceptance evidence: ${scenario.name}`, async () => {
    await mkdir(output, { recursive: true })
    const state = structuredClone(config.state)
    const task = {
      ...state.graph.tasks[1],
      id: 'review-fixture',
      title: 'Review display fixture',
      status: 'review',
      parentTaskId: null,
      predecessorIds: []
    }
    const purpose = {
      type: 'review',
      mode: scenario.evidenceOnly ? 'evidence_only' : 'execution',
      ...(scenario.evidenceOnly ? {} : { candidatePaths: ['plugin'] }),
      implementationExecutionId: implementationId,
      implementationInvocationId: invocationId,
      specificationDigest,
      evidence
    }
    const verdict = { pass: 'Pass', changes_required: 'Changes required', indeterminate: 'Indeterminate' }[
      scenario.verdict
    ]
    const report = {
      format: 'markdown',
      markdown: [
        '# ' + verdict,
        ...(scenario.evidenceOnly
          ? ['Static evidence supports the requirements']
          : [
              'Independent acceptance summary',
              'Run plugin smoke test: npm run test:smoke',
              'Expected: The plugin responds correctly',
              'Actual: Observed plugin response (evidence/smoke.log)',
              (scenario.verdict === 'pass' ? 'Suggestion' : 'Blocking') + ': Plugin result feedback',
              'Install the candidate and invoke the example API',
              'Expected response / Observed response'
            ]),
        'Fixture environment only',
        '<strong>Untrusted evidence</strong>'
      ].join('\n')
    }
    // Exercise both missing grants independently. A review report never grants a task decision.
    const canEditPlan = !!scenario.evidenceOnly
    const manifest = config.hostContext.manifest
    const actions = manifest.actions.filter(({ key }) => key !== 'decide-task-reference')
    if (!canEditPlan) actions.push({ key: 'decide-task-reference' })
    const decisions = []
    state.graph = {
      ...state.graph,
      canEditPlan,
      tasks: [{ ...task, executionCount: 2 }],
      executions: [reviewId, implementationId].map((id, index) => ({
        ...state.graph.executions[0],
        id,
        attempt: 2 - index,
        taskId: task.id,
        invocationId,
        invocationStatus: 'succeeded'
      }))
    }
    state.detail = {
      id: task.id,
      revision: 1,
      status: 'review',
      requirements: ['Plugin works after installation'],
      decisionOptions: [{ implementationExecutionId: implementationId, decisionRef: 'fixture-decision' }],
      executions: [
        {
          id: reviewId,
          attempt: 2,
          invocationId,
          invocationStatus: 'succeeded',
          runtimeProvider: 'sandbox',
          purpose,
          reviewReport: report,
          executionBudget: { maxDurationSeconds: 7200, deadline: '2026-11-11T12:00:00.000Z' }
        },
        {
          id: implementationId,
          attempt: 1,
          invocationId,
          invocationStatus: 'succeeded',
          runtimeProvider: 'sandbox',
          purpose: {
            type: 'implementation',
            reviewer: { bindingId: reviewId, mode: purpose.mode },
            rework: { reviewExecutionId: reviewId, feedback: 'F1' }
          }
        }
      ]
    }
    const preview = await startRemoteViewPreview(
      {
        ...config,
        state,
        renderers,
        isolatedOrigin: true,
        logStartup: false,
        logErrors: false,
        hostContext: {
          ...config.hostContext,
          locale: scenario.locale,
          manifest: { ...manifest, actions },
          theme: {
            mode: scenario.mode,
            tokens:
              scenario.mode === 'dark'
                ? {
                    colorBackground: '#09090b',
                    colorForeground: '#fafafa',
                    colorCard: '#18181b',
                    colorCardForeground: '#fafafa',
                    colorPopover: '#18181b',
                    colorPopoverForeground: '#fafafa',
                    colorBorder: '#3f3f46',
                    colorMuted: '#27272a',
                    colorMutedForeground: '#a1a1aa',
                    colorSecondary: '#27272a',
                    colorSecondaryForeground: '#fafafa'
                  }
                : config.hostContext.theme.tokens
          }
        },
        handleRequest(message, context) {
          if (message.actionKey === 'decide-task-reference') decisions.push(message.input)
          const params = message.query?.parameters
          if (message.type === 'requestData' && params?.resource === 'executions') {
            return {
              data: {
                items: context.state.graph.executions.filter((ex) => params.taskIds.includes(ex.taskId)),
                next: null,
                version: 'executions-v1'
              }
            }
          }
          if (message.type === 'requestData' && params?.resource === 'execution-detail') {
            const detail = context.state.detail
            assert.equal(params.taskId, detail.id)
            return {
              data: {
                item: { ...detail, executions: detail.executions.filter((ex) => ex.id === params.executionId) },
                version: params.executionId
              }
            }
          }
          return config.handleRequest(message, context)
        }
      },
      { port: 0 }
    )
    const browser = await chromium.launch({ headless: true })
    const page = await browser.newPage({ viewport: { width: scenario.width, height: 900 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const zh = scenario.locale.startsWith('zh')
    try {
      await page.goto(preview.url)
      const frame = page.frameLocator('#remote-view')
      await frame.getByRole('tab', { name: zh ? '全部任务' : 'All tasks', exact: true }).click()
      await frame.getByText(task.title, { exact: true }).click()
      const dialog = frame.getByRole('dialog')
      await expect(dialog).toHaveCSS(
        'background-color',
        scenario.mode === 'dark' ? 'rgb(24, 24, 27)' : 'rgb(255, 255, 255)'
      )
      await dialog.getByRole('tab', { name: zh ? /执行记录/ : /Executions/ }).click()
      await dialog.getByRole('button', { name: /#2/ }).click()
      const detail = dialog.getByRole('region', { name: zh ? '结果与验收' : 'Results & acceptance', exact: true })
      await expect(detail).toBeVisible()
      await expect(detail).toContainText(zh ? '运行成功' : 'Succeeded')
      await expect(detail).toContainText(zh ? '执行上限 2 h' : 'Execution limit 2 h')
      await expect(detail.locator(`[title^="${zh ? '截止时间' : 'Deadline'}:"]`)).toHaveCount(1)
      await expect(detail).toContainText('# ' + verdict)
      await expect(detail).toContainText('<strong>Untrusted evidence</strong>')
      await expect(detail.locator('strong')).toHaveCount(0)
      const accept = detail.getByRole('button', { name: zh ? '确认完成' : 'Accept task', exact: true })
      const requestRework = detail.getByRole('button', { name: zh ? '要求返工' : 'Request rework', exact: true })
      await expect(accept).toHaveCount(0)
      await expect(requestRework).toHaveCount(0)
      if (scenario.evidenceOnly) {
        await expect(detail).toContainText('Independent review · evidence only')
        await expect(detail).toContainText('Static evidence supports the requirements')
        await expect(detail).not.toContainText('Run plugin smoke test')
      } else {
        await expect(detail).toContainText(zh ? '独立验收 · 实际执行' : 'Independent acceptance · execution')
        for (const text of [
          'Independent acceptance summary',
          'Run plugin smoke test',
          'npm run test:smoke',
          'The plugin responds correctly',
          'Observed plugin response',
          'evidence/smoke.log',
          'Plugin result feedback',
          'Install the candidate',
          'Expected response',
          'Observed response'
        ])
          await expect(detail).toContainText(text)
        await expect(detail).toContainText(scenario.verdict === 'pass' ? 'Suggestion' : 'Blocking')
      }
      await expect(detail).toContainText('Fixture environment only')
      assert.equal(await dialog.evaluate((element) => element.scrollWidth > element.clientWidth), false)
      assert.deepEqual(errors, [])
      await page.screenshot({ path: resolve(output, `${scenario.name}.png`) })
      await dialog.getByRole('button', { name: /#1/ }).click()
      const reviewMode = scenario.evidenceOnly ? 'Evidence only' : zh ? '实际执行' : 'Execution'
      await expect(detail).toContainText((zh ? '独立验收方式' : 'Independent review mode') + ' · ' + reviewMode)
      const rework = detail.getByText(zh ? '本次返工反馈: F1' : 'Rework findings: F1', { exact: true })
      await rework.scrollIntoViewIfNeeded()
      await expect(rework).toBeInViewport()
      await expect(detail.getByLabel(zh ? '完成或返工依据' : 'Acceptance or rework rationale')).toBeDisabled()
      await expect(accept).toBeDisabled()
      await expect(requestRework).toBeDisabled()
      assert.deepEqual(decisions, [])
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
      await preview.close()
    }
  })
}
