import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium, expect } from '@playwright/test'
import { startRemoteViewPreview } from '../remote-view-preview/preview-host.mjs'
import config from '../../packages/server-ai/src/xpert-project/remote-components/project-tasks/preview.config.mjs'

const root = resolve(import.meta.dirname, '../..')
const output = process.env.PROJECT_TASKS_E2E_OUTPUT ?? resolve(tmpdir(), 'project-task-delegations')
const componentRoot = process.env.PROJECT_TASKS_E2E_COMPONENT_ROOT ?? config.component.root
if (!process.env.PROJECT_TASKS_E2E_COMPONENT_ROOT)
  execFileSync(process.execPath, [resolve(config.component.root, 'build.mjs'), '--check'], { cwd: root, stdio: 'pipe' })

for (const width of [1440, 420])
  test(`delegated execution history and navigation at ${width}px`, async () => {
    await mkdir(output, { recursive: true })
    const state = structuredClone(config.state),
      graph = state.pipeline
    const node = graph.nodes[0],
      task = graph.tasks.tasks.find((item) => node.taskIds.includes(item.id))
    node.projection.title = task.title = '开发、自测并更新 PR'
    graph.round.sequence = 2
    graph.executionAttribution = { scope: 'node_round', unattributedCount: 0 }
    const parent = {
      id: randomUUID(),
      taskId: task.id,
      attempt: 5,
      status: 'succeeded',
      runtimeStatus: 'success',
      runtimeProvider: 'xpert-task',
      agentExecutionId: randomUUID(),
      runtimeStartedAt: '2026-12-04T00:00:00Z',
      runtimeCompletedAt: '2026-12-04T00:01:00Z',
      delegations: [1, 2, 3, 4].map((number) => ({
        id: randomUUID(),
        invocationId: randomUUID(),
        taskId: randomUUID(),
        taskTitle: '实现健康检查接口 /healthz',
        attempt: number,
        status: 'failed',
        invocationStatus: 'failed',
        createdAt: `2026-12-04T00:0${number}:00Z`,
        runtimeStartedAt: `2026-12-04T00:0${number}:00Z`,
        runtimeCompletedAt: `2026-12-04T00:0${number}:30Z`,
        runtimeProvider: number === 4 ? 'claude-computer' : 'codex-computer',
        runtimeToolId: number === 4 ? 'claude' : 'codex',
        error: `网络连接失败 · attempt ${number}`
      }))
    }
    const earlier = [1, 2, 3, 4].map((attempt) => ({
      ...parent,
      id: randomUUID(),
      agentExecutionId: randomUUID(),
      attempt,
      status: 'failed',
      runtimeStatus: 'failed',
      runtimeStartedAt: `2026-12-03T23:5${attempt}:00Z`,
      runtimeCompletedAt: `2026-12-03T23:5${attempt}:30Z`,
      delegations: []
    }))
    graph.tasks.executions = [parent, ...earlier]
    node.executionIds = graph.tasks.executions.map((item) => item.id)
    for (const other of graph.nodes.filter((item) => item.id !== node.id)) other.executionIds = []
    const history = structuredClone(graph)
    history.roundId = randomUUID()
    history.round.sequence = 1
    history.historical = true
    history.historyComplete = true
    history.cursor = 'old'
    history.snapshotAt = '2026-12-03T23:00:00Z'
    history.tasks.executions = [
      {
        ...parent,
        id: randomUUID(),
        attempt: 1,
        delegations: [
          {
            ...parent.delegations[0],
            id: randomUUID(),
            invocationId: randomUUID(),
            taskTitle: '上一轮独立记录',
            status: 'succeeded',
            invocationStatus: 'succeeded',
            error: null
          }
        ]
      }
    ]
    history.nodes[0].executionIds = [history.tasks.executions[0].id]
    state.history = history
    state.graph = { ...graph.tasks, canEditPlan: false }
    const opened = [],
      errors = []
    const preview = await startRemoteViewPreview(
      {
        ...config,
        component: { ...config.component, root: componentRoot },
        state,
        logStartup: false,
        hostContext: { ...config.hostContext, locale: 'zh-Hans' },
        handleRequest(message, context) {
          if (message.type === 'executeAction' && message.actionKey === 'execution-target') {
            const child = [...parent.delegations, ...history.tasks.executions[0].delegations].find(
              (item) => item.id === message.input.taskExecutionId
            )
            if (child)
              return {
                data: {
                  success: true,
                  data: {
                    target: 'workbench.view',
                    viewKey: 'platform.coding-execution__execution',
                    selectionId: child.invocationId,
                    projectId: graph.projectId
                  }
                }
              }
          }
          if (message.type === 'invokeClientCommand' && message.commandKey === 'workbench.navigation.open')
            opened.push(message.payload)
          return config.handleRequest(message, context)
        }
      },
      { port: 0 }
    )
    const browser = await chromium.launch({ headless: true })
    const page = await browser.newPage({ viewport: { width, height: width < 600 ? 700 : 1000 } })
    page.on('pageerror', (error) => errors.push(error.message))
    try {
      await page.goto(preview.url)
      const frame = page.frameLocator('#remote-view')
      await frame.getByRole('tab', { name: '流水线', exact: true }).click()
      const summary = frame.getByRole('button', { name: /编程执行（CLI）· 4/ }).last()
      await expect(summary).toBeVisible()
      const card = frame.locator('[data-pipeline-executions="node"]')
      const lane = frame.locator('[data-pipeline-executions="lane"]')
      const dots = card.getByRole('button', { name: /第 .* 次执行/ })
      const historyButton = card.getByRole('button', { name: /查看全部 5 次执行/ })
      await expect(historyButton).toHaveText('+2')
      await expect(dots).toHaveCount(3)
      await expect(dots.first()).toHaveAccessibleName(/第 3 次执行/)
      await expect(dots.last()).toHaveAccessibleName(/第 5 次执行/)
      await expect(lane.getByRole('button', { name: /查看全部 5 次执行/ })).toHaveText('5 次')
      for (const group of [lane, card]) {
        assert.ok(
          await group.evaluate((el) => {
            const bounds = el.getBoundingClientRect()
            return [el, ...el.querySelectorAll('button, div')].every((part) => {
              const rect = part.getBoundingClientRect()
              return (
                part.scrollWidth <= part.clientWidth + 1 &&
                rect.left >= bounds.left - 1 &&
                rect.right <= bounds.right + 1
              )
            })
          }),
          'execution summary must fit without nested scrolling'
        )
      }
      await page.screenshot({ path: resolve(output, `summary-${width}.png`) })
      await historyButton.press('Enter')
      const historyPanel = frame.locator('[data-slot="popover-content"]')
      await expect(historyPanel.getByRole('heading', { name: '执行记录 · 5 次' })).toBeVisible()
      await expect(historyPanel.getByRole('heading', { name: task.title })).toBeVisible()
      await expect(historyPanel.getByRole('button', { name: /第 .* 次执行/ })).toHaveCount(5)
      await expect(historyPanel).toBeInViewport({ ratio: 1 })
      await expect(historyPanel).toHaveCSS('opacity', '1')
      await page.screenshot({ path: resolve(output, `history-${width}.png`) })
      await historyPanel.getByRole('button', { name: /第 1 次执行/ }).click()
      await expect.poll(() => opened.at(-1)?.executionId).toBe(earlier[0].agentExecutionId)
      await page.keyboard.press('Escape')
      await expect(historyButton).toBeFocused()
      await dots.first().click()
      await expect.poll(() => opened.at(-1)?.executionId).toBe(earlier[2].agentExecutionId)
      assert.equal(opened.length, 2)
      opened.length = 0
      await lane.getByRole('button', { name: /查看全部 5 次执行/ }).click()
      await expect(historyPanel.getByRole('heading', { name: task.title })).toBeVisible()
      await page.keyboard.press('Escape')
      await summary.click({ timeout: 4000 })
      await expect(historyPanel.getByRole('heading', { name: '编程执行（CLI）· 4' })).toBeVisible()
      await expect(frame.locator('[data-delegated-execution]')).toHaveCount(4)
      await expect(frame.locator(`[data-delegated-execution="${parent.delegations[3].id}"]`)).toContainText(
        'Claude Code'
      )
      const second = frame.locator(`[data-delegated-execution="${parent.delegations[1].id}"]`)
      await second.getByRole('button', { name: '打开编程执行', exact: true }).click({ timeout: 5000 })
      await expect.poll(() => opened.length).toBe(1)
      assert.equal(opened[0].viewKey, 'platform.coding-execution__execution')
      assert.equal(opened[0].selectionId, parent.delegations[1].invocationId)
      const popover = frame.locator('[data-slot="popover-content"]')
      await expect(popover).toBeInViewport({ ratio: 1 })
      assert.ok(await popover.evaluate((element) => element.scrollWidth <= element.clientWidth + 1))
      await popover.evaluate((element) => {
        element.scrollTop = 0
      })
      await expect(popover.getByRole('heading', { name: '编程执行（CLI）· 4' })).toBeInViewport()
      await page.screenshot({ path: resolve(output, `delegations-${width}.png`) })
      await page.keyboard.press('Escape')
      await frame
        .getByRole('button')
        .filter({ has: frame.locator('span[title="开发、自测并更新 PR"]') })
        .click()
      const dialog = frame.getByRole('dialog')
      await dialog.getByRole('tab', { name: /执行记录/ }).click()
      await expect(dialog).toContainText('Assistant')
      await expect(dialog.locator('[data-delegated-execution]')).toHaveCount(4)
      await expect(dialog).toContainText('网络连接失败 · attempt 2')
      await dialog.locator('[data-delegated-execution]').last().getByRole('button', { name: '打开编程执行' }).click()
      await expect.poll(() => opened.length).toBe(2)
      assert.equal(opened[1].selectionId, parent.delegations[3].invocationId)
      await expect(dialog.getByRole('tab', { name: /执行记录/ })).toBeInViewport()
      await expect(dialog.getByRole('button', { name: '关闭', exact: true })).toBeInViewport()
      await page.screenshot({ path: resolve(output, `node-history-${width}.png`) })
      await page.keyboard.press('Escape')
      await frame.getByRole('combobox', { name: '历史轮次', exact: true }).click()
      await frame.getByRole('option').filter({ hasText: '1' }).click()
      const oldSummary = frame.getByRole('button', { name: /编程执行（CLI）· 1/ }).last()
      await expect(oldSummary).toBeVisible()
      await oldSummary.click()
      await expect(frame.locator('[data-delegated-execution]')).toHaveCount(1)
      await expect(frame.locator('[data-delegated-execution]')).toContainText('上一轮独立记录')
      assert.deepEqual(errors, [])
    } catch (error) {
      await page.screenshot({ path: resolve(output, `failure-${width}.png`) })
      console.error(await page.frameLocator('#remote-view').locator('body').innerText(), errors)
      throw error
    } finally {
      await browser.close()
      await preview.close()
    }
  })
