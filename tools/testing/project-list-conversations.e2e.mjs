import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium, expect } from '@playwright/test'
import { startRemoteViewPreview } from '../remote-view-preview/preview-host.mjs'

const workspaceRoot = resolve(import.meta.dirname, '../..')
const creator = { id: randomUUID(), name: '林晓', imageUrl: null }
const rows = Array.from({ length: 26 }, (_, index) => ({
  id: randomUUID(),
  name: `项目 ${index + 1}`,
  description: '项目会话展开验收',
  myRole: 'owner',
  creator: index === 1 ? null : creator,
  archived: false,
  canEdit: true,
  canManage: true,
  applicationKey: 'platform',
  projectTypeKey: 'general',
  updatedAt: '2026-12-04T02:00:00.000Z'
}))
const children = Array.from({ length: 21 }, (_, index) => ({
  id: randomUUID(),
  title: `验收会话 ${index + 1}`,
  threadId: randomUUID(),
  creator: { ...creator, name: '陈明' },
  assistantName: '交付协调员',
  status: ['busy', 'idle', 'interrupted', 'paused', 'pausing', 'error', null][index % 7],
  updatedAt: '2026-12-04T02:10:00.000Z'
}))

test('lazy conversations: attribution, scoped paging, cache, errors, navigation and context invalidation', async () => {
  const requests = [],
    commands = [],
    browserErrors = []
  let failPage = true,
    failNavigation = true,
    slowResolve
  const instanceId = 'project-list-conversations-test'
  const preview = await startRemoteViewPreview(
    {
      workspaceRoot,
      instanceId,
      title: 'Project list',
      isolatedOrigin: true,
      logStartup: false,
      logErrors: false,
      component: {
        root:
          process.env.PROJECT_LIST_E2E_COMPONENT_ROOT ||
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
          assert.equal(message.commandKey, 'workbench.navigation.open')
          commands.push(message.payload)
          if (failNavigation) {
            failNavigation = false
            return { data: { success: false, message: '此会话不允许从当前工作台打开' } }
          }
          return { data: { success: true } }
        }
        assert.equal(message.type, 'requestData')
        requests.push(message.query)
        const { page = 1, pageSize = 25, parameters = {} } = message.query
        if (parameters.operation === 'conversations') {
          if (parameters.projectId === rows[2].id)
            return await new Promise((resolve) => {
              slowResolve = resolve
            })
          if (page === 2 && failPage) {
            failPage = false
            throw Error('会话分页暂时不可用')
          }
          const items = parameters.projectId === rows[0].id ? children : []
          return {
            data: { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize }
          }
        }
        return {
          data: {
            items: rows.slice((page - 1) * pageSize, page * pageSize),
            total: rows.length,
            summary: { assistantName: '交付协调员', types: [{ applicationKey: 'platform', projectTypeKey: 'general' }] }
          }
        }
      }
    },
    { port: 0 }
  )
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 1380, height: 920 } })
    page.on('pageerror', (error) => browserErrors.push(error.message))
    await page.goto(preview.url)
    const frame = page.frameLocator('#remote-view')
    const expand = (n) => frame.getByRole('button', { name: `展开会话 · 项目 ${n}`, exact: true })
    const collapse = (n) => frame.getByRole('button', { name: `收起会话 · 项目 ${n}`, exact: true })
    const childRequests = () => requests.filter((q) => q.parameters.operation === 'conversations')
    await expect(expand(1)).toBeVisible()
    assert.equal(childRequests().length, 0)
    await expect(frame.getByRole('columnheader', { name: '创建人' })).toBeVisible()
    await expect(
      frame
        .getByRole('row', { name: /项目 2 项目会话展开验收/ })
        .getByText('未知创建人')
        .last()
    ).toBeVisible()
    await expand(1).focus()
    await page.keyboard.press('ArrowRight')
    await expect(collapse(1)).toHaveAttribute('aria-expanded', 'true')
    await expect(frame.getByText('验收会话 20', { exact: true })).toBeVisible()
    assert.equal(childRequests().length, 1)
    await expect(
      frame
        .getByRole('row', { name: /验收会话 1 / })
        .getByText('陈明')
        .last()
    ).toBeVisible()
    await expect(frame.getByText('运行中', { exact: true }).first()).toBeVisible()
    await expect(frame.getByText('需要关注', { exact: true }).first()).toBeVisible()
    await expect(frame.getByText('未知状态', { exact: true }).first()).toBeVisible()
    await collapse(1).click()
    await expect(frame.getByText('验收会话 1', { exact: true })).toHaveCount(0)
    await expand(1).click()
    await expect(frame.getByText('验收会话 1', { exact: true })).toBeVisible()
    assert.equal(childRequests().length, 1)
    await frame.getByRole('button', { name: '加载更多会话', exact: true }).click()
    await expect(frame.getByRole('alert')).toContainText('会话分页暂时不可用')
    await expect(frame.getByText('验收会话 1', { exact: true })).toBeVisible()
    await frame.getByRole('button', { name: '重试', exact: true }).click()
    await expect(frame.getByText('验收会话 21', { exact: true })).toBeVisible()
    await expect(frame.getByText('会话 21 / 21', { exact: true })).toBeVisible()
    await expect(frame.getByRole('button', { name: '加载更多会话', exact: true })).toHaveCount(0)
    await expand(2).click()
    await expect(frame.getByText('此项目暂无会话')).toBeVisible()
    const open = (n) =>
      frame.getByRole('row', { name: new RegExp(`验收会话 ${n} `) }).getByRole('button', { name: '打开会话' })
    const beforeOpen = requests.length
    await open(1).click()
    await expect(frame.getByRole('alert')).toContainText('此会话不允许从当前工作台打开')
    await open(2).click()
    await expect(frame.getByRole('alert')).toHaveCount(0)
    await open(3).click()
    await expect.poll(() => commands.length).toBe(3)
    assert.equal(requests.length, beforeOpen)
    assert.deepEqual(
      commands.map((command) => command.conversationId),
      children.slice(0, 3).map((row) => row.id)
    )
    assert.equal(commands[1].threadId, children[1].threadId)
    assert.equal(commands[1].preserveView, true)
    assert.ok(
      Object.values(commands[1].parameters).every(
        (value) => value === null || ['string', 'number', 'boolean'].includes(typeof value)
      )
    )
    assert.deepEqual(commands[1].parameters.expandedProjectIds, [rows[0].id, rows[1].id].join(','))
    const beforeRefresh = childRequests().length
    await frame.getByRole('button', { name: '刷新', exact: true }).click()
    await expect(frame.getByText('验收会话 20', { exact: true })).toBeVisible()
    await expect.poll(() => childRequests().length).toBe(beforeRefresh + 2)
    await expect(collapse(1)).toHaveAttribute('aria-expanded', 'true')
    await frame.getByRole('button', { name: '下一页', exact: true }).click()
    await expect(expand(26)).toBeVisible()
    await frame.getByRole('button', { name: '上一页', exact: true }).click()
    await expect(frame.getByText('验收会话 1', { exact: true })).toBeVisible()
    assert.equal(childRequests().length, beforeRefresh + 2)
    if (process.env.PROJECT_LIST_E2E_OUTPUT) {
      await mkdir(process.env.PROJECT_LIST_E2E_OUTPUT, { recursive: true })
      await collapse(1).scrollIntoViewIfNeeded()
      await page
        .locator('#remote-view')
        .screenshot({ path: resolve(process.env.PROJECT_LIST_E2E_OUTPUT, 'conversations-light.png') })
    }
    await page.setViewportSize({ width: 390, height: 800 })
    await expect(open(1)).toBeVisible()
    await expect(
      frame
        .getByRole('row', { name: /验收会话 1 / })
        .getByText('陈明')
        .first()
    ).toBeVisible()
    assert.equal(await frame.locator('body').evaluate((body) => body.scrollWidth > body.clientWidth), false)
    if (process.env.PROJECT_LIST_E2E_OUTPUT)
      await page
        .locator('#remote-view')
        .screenshot({ path: resolve(process.env.PROJECT_LIST_E2E_OUTPUT, 'conversations-narrow.png') })
    await page.setViewportSize({ width: 1380, height: 920 })
    // The host changes identity while a child request is in flight. The old response must never render.
    await expand(3).click()
    await expect.poll(() => !!slowResolve).toBe(true)
    await page.evaluate(
      ({ instanceId, initialQuery }) => {
        document.querySelector('#remote-view').contentWindow.postMessage(
          {
            channel: 'xpertai.remote_component',
            protocolVersion: 1,
            instanceId,
            scopeRevision: 2,
            type: 'init',
            locale: 'en-US',
            initialQuery,
            manifest: { key: 'platform.project-list__list' },
            theme: {
              mode: 'dark',
              density: 'compact',
              tokens: {
                colorBackground: '#09090b',
                colorForeground: '#fafafa',
                colorMuted: '#27272a',
                colorMutedForeground: '#a1a1aa',
                colorBorder: '#3f3f46',
                colorCard: '#18181b'
              }
            }
          },
          '*'
        )
      },
      { instanceId, initialQuery: { parameters: { directoryPage: 2, expandedProjectIds: rows[25].id } } }
    )
    await expect(frame.getByRole('button', { name: 'Hide conversations · 项目 26', exact: true })).toBeVisible()
    await expect(frame.getByText('No conversations in this project')).toBeVisible()
    slowResolve({
      data: { items: [{ ...children[0], title: 'STALE PRIVATE RESULT' }], total: 1, page: 1, pageSize: 20 }
    })
    await expect(frame.getByText('STALE PRIVATE RESULT')).toHaveCount(0)
    await expect(frame.getByText('验收会话 1', { exact: true })).toHaveCount(0)
    await expect(frame.getByText('2 / 2', { exact: true })).toBeVisible()
    await expect(frame.locator('html')).toHaveClass(/dark/)
    await expect(frame.locator('main')).toHaveCSS('background-color', 'rgb(9, 9, 11)')
    if (process.env.PROJECT_LIST_E2E_OUTPUT)
      await page
        .locator('#remote-view')
        .screenshot({ path: resolve(process.env.PROJECT_LIST_E2E_OUTPUT, 'conversations-dark.png') })
    assert.deepEqual(browserErrors, [])
  } finally {
    slowResolve?.({ data: { items: [], total: 0, page: 1, pageSize: 20 } })
    await browser.close()
    await preview.close()
  }
})
