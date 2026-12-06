import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium, expect } from '@playwright/test'
import { startRemoteViewPreview } from '../remote-view-preview/preview-host.mjs'

const workspaceRoot = resolve(import.meta.dirname, '../..')
const projectId = randomUUID(),
  conversationId = randomUUID(),
  taskId = randomUUID(),
  runId = randomUUID(),
  childId = randomUUID(),
  threadId = randomUUID()
const attemptAssistantId = randomUUID()
const now = '2026-12-04T09:00:00.000Z'
const node = (id, kind, title, expandable = false) => ({ id, kind, title, expandable })
const attempts = Array.from({ length: 21 }, (_, i) => ({
  ...node(randomUUID(), 'attempt', `尝试 ${i + 1}`, i === 0),
  attempt: i + 1,
  status: 'succeeded'
}))

test('progressive tree: lazy branches, paging, retry, exact navigation, state restore and scope isolation', async () => {
  const reads = [],
    commands = [],
    errors = []
  let failMore = true,
    slowResolve
  const instanceId = 'conversation-tree-e2e'
  const preview = await startRemoteViewPreview(
    {
      workspaceRoot,
      instanceId,
      title: 'Project tree',
      isolatedOrigin: true,
      logStartup: false,
      logErrors: false,
      component: {
        root:
          process.env.PROJECT_LIST_E2E_COMPONENT_ROOT ??
          resolve(workspaceRoot, 'packages/server-ai/src/xpert-project/remote-components/project-list'),
        runtime: 'react'
      },
      hostContext: {
        locale: 'zh-Hans',
        scopeRevision: 1,
        manifest: { key: 'platform.project-list__list' },
        theme: { mode: 'light', density: 'compact', tokens: {} }
      },
      async handleRequest(message) {
        if (message.type === 'invokeClientCommand') {
          commands.push(message.payload)
          return { data: { success: true } }
        }
        assert.equal(message.type, 'requestData')
        const q = message.query
        reads.push(q)
        const p = q.parameters ?? {}
        if (p.operation === 'conversations')
          return {
            data: {
              items: [
                {
                  id: conversationId,
                  title: '验收会话',
                  threadId,
                  status: 'interrupted',
                  updatedAt: now,
                  creator: { id: randomUUID(), name: '创建人' },
                  assistantName: '交付协调员'
                }
              ],
              total: 1,
              page: 1,
              pageSize: 20
            }
          }
        if (p.operation === 'attempt-target')
          return {
            data: {
              item: {
                target: 'assistant.execution',
                projectId,
                xpertId: attemptAssistantId,
                conversationId,
                threadId,
                executionId: runId
              }
            }
          }
        if (p.operation === 'conversation-tree') {
          let items = []
          if (p.section === 'overview')
            items = ['pending', 'tasks', 'executions', 'outputs'].map((kind) => node(kind, kind, kind, true))
          if (p.section === 'tasks')
            items = [
              { ...node(taskId, 'task', '交付验收', true), status: 'review', relations: ['origin', 'execution'] }
            ]
          if (p.section === 'attempts') {
            if (q.cursor && failMore) {
              failMore = false
              throw Error('尝试分页失败')
            }
            return {
              data: {
                items: q.cursor ? attempts.slice(20) : attempts.slice(0, 20),
                nextCursor: q.cursor ? null : 'page2'
              }
            }
          }
          if (p.section === 'executions')
            items = [{ ...node(runId, 'execution', '根执行', true), executionId: runId, threadId, status: 'success' }]
          if (p.section === 'attempt-children') items = [node(childId, 'execution', '尝试的直接子执行')]
          if (p.section === 'children')
            items =
              p.parentId === runId
                ? [{ ...node(childId, 'execution', '直接子执行', true), executionId: childId, threadId }]
                : [node(randomUUID(), 'execution', '孙执行')]
          if (p.section === 'outputs')
            items = [
              {
                ...node('output1', 'output', '验收报告'),
                messageId: randomUUID(),
                resourceType: 'artifact',
                versionId: randomUUID()
              }
            ]
          if (p.section === 'pending')
            return await new Promise((r) => {
              slowResolve = r
            })
          return {
            data: { items, nextCursor: null, ...(p.section === 'outputs' ? { coverage: 'recorded_outputs' } : {}) }
          }
        }
        return {
          data: {
            items: [
              {
                id: projectId,
                name: '交付项目',
                updatedAt: now,
                creator: { id: randomUUID(), name: '项目创建人' },
                myRole: 'owner',
                canEdit: true,
                canManage: true,
                archived: false
              }
            ],
            total: 1,
            summary: { assistantName: '交付协调员', types: [] }
          }
        }
      }
    },
    { port: 0 }
  )
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(preview.url)
    const frame = page.frameLocator('#remote-view'),
      expand = (name) => frame.getByRole('button', { name: `展开详情 · ${name}`, exact: true }),
      collapse = (name) => frame.getByRole('button', { name: `收起详情 · ${name}`, exact: true })
    await frame.getByRole('button', { name: '展开会话 · 交付项目', exact: true }).click()
    await expect(expand('验收会话')).toBeVisible()
    assert.equal(reads.filter((q) => q.parameters.operation === 'conversation-tree').length, 0)
    await expand('验收会话').click()
    await expect(expand('关联任务')).toBeVisible()
    assert.deepEqual(
      reads.filter((q) => q.parameters.operation === 'conversation-tree').map((q) => q.parameters.section),
      ['overview']
    )
    await expand('关联任务').click()
    await expand('交付验收').click()
    await expect(frame.getByText('尝试 20', { exact: true })).toBeVisible()
    await frame.getByRole('button', { name: '加载更多', exact: true }).click()
    await expect(frame.getByRole('alert')).toContainText('尝试分页失败')
    await frame.getByRole('button', { name: '重试', exact: true }).click()
    await expect(frame.getByText('尝试 21', { exact: true })).toBeVisible()
    await expand('尝试 1').click()
    await expect(frame.getByText('尝试的直接子执行', { exact: true })).toBeVisible()
    assert.equal(
      reads.filter((q) => q.parameters.section === 'attempt-children')[0].parameters.parentId,
      attempts[0].id
    )
    const before = reads.length
    await collapse('关联任务').click()
    await expand('关联任务').click()
    await expect(frame.getByText('尝试 21', { exact: true })).toBeVisible()
    assert.equal(reads.length, before)
    await expand('执行记录').click()
    await expand('根执行').click()
    await expect(expand('直接子执行')).toBeVisible()
    assert.equal(reads.filter((q) => q.parameters.parentId === childId).length, 0)
    await expand('直接子执行').click()
    await expect(frame.getByText('孙执行', { exact: true })).toBeVisible()
    await expand('产物').click()
    await expect(frame.getByText('固定版本', { exact: true })).toBeVisible()
    await frame.getByRole('button', { name: '查看产物原文', exact: true }).click()
    await expect.poll(() => commands.at(-1)?.target).toBe('assistant.conversation')
    assert.equal(commands.at(-1).target, 'assistant.conversation')
    assert.ok(commands.at(-1).messageId)
    const saved = commands.at(-1).parameters
    assert.equal(JSON.parse(saved.treeState).pages[`${conversationId}/attempts/${taskId}`], 2)
    await frame.getByText('尝试 1', { exact: true }).locator('..').getByRole('button', { name: '查看详情' }).click()
    await expect.poll(() => commands.at(-1)?.target).toBe('assistant.execution')
    assert.equal(commands.at(-1).target, 'assistant.execution')
    assert.equal(commands.at(-1).executionId, runId)
    assert.equal(commands.at(-1).xpertId, attemptAssistantId)
    await frame.getByText('交付验收', { exact: true }).locator('..').getByRole('button', { name: '查看详情' }).click()
    await expect.poll(() => commands.at(-1)?.parameters?.taskId).toBe(taskId)
    assert.equal(commands.at(-1).parameters.taskId, taskId)
    const init = async (parameters, revision = 1) =>
      page.evaluate(
        ({ instanceId, parameters, revision }) =>
          document.querySelector('#remote-view').contentWindow.postMessage(
            {
              channel: 'xpertai.remote_component',
              protocolVersion: 1,
              type: 'init',
              instanceId,
              scopeRevision: revision,
              locale: 'zh-Hans',
              initialQuery: { parameters }
            },
            '*'
          ),
        { instanceId, parameters, revision }
      )
    // Same-scope history changes restore UI while retaining already loaded branch pages.
    await init({ expandedProjectIds: projectId, treeState: JSON.stringify({ expanded: [] }) })
    await expect(expand('验收会话')).toBeVisible()
    const cached = reads.length
    await init(saved)
    await expect(frame.getByText('尝试 21', { exact: true })).toBeVisible()
    assert.equal(reads.length, cached)
    if (process.env.PROJECT_TREE_E2E_OUTPUT) {
      await mkdir(process.env.PROJECT_TREE_E2E_OUTPUT, { recursive: true })
      await page
        .locator('#remote-view')
        .screenshot({ path: resolve(process.env.PROJECT_TREE_E2E_OUTPUT, 'tree-light.png') })
    }
    await page.setViewportSize({ width: 390, height: 800 })
    assert.equal(await frame.locator('body').evaluate((b) => b.scrollWidth > b.clientWidth), false)
    await page.setViewportSize({ width: 1400, height: 1000 })
    await expand('待处理').click()
    await expect.poll(() => !!slowResolve).toBe(true)
    await init({}, 2)
    await expect(frame.getByRole('button', { name: '展开会话 · 交付项目' })).toBeVisible()
    slowResolve({ data: { items: [node('stale', 'attention', 'STALE PRIVATE')], nextCursor: null } })
    await expect(frame.getByText('STALE PRIVATE')).toHaveCount(0)
    assert.deepEqual(errors, [])
  } finally {
    slowResolve?.({ data: { items: [], nextCursor: null } })
    await browser.close()
    await preview.close()
  }
})
