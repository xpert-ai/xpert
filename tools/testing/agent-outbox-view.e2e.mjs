import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { chromium, expect } from '@playwright/test'
import { startRemoteViewPreview } from '../remote-view-preview/preview-host.mjs'

const workspaceRoot = resolve(import.meta.dirname, '../..')
const screenshots = process.env.XPERT_OUTBOX_SCREENSHOTS
async function checkWidth(frame, label) {
  assert(await frame.locator('main').evaluate((node) => node.scrollWidth <= node.clientWidth))
  if (screenshots) await frame.locator('body').screenshot({ path: resolve(screenshots, label + '.png') })
}
for (const admin of [true, false]) {
  test(
    admin
      ? 'Managers configure and publish a rule, inspect a receipt and confirm one retry'
      : 'Members only see their own redacted send history',
    async () => {
      const browser = await chromium.launch()
      const actions = []
      let switched = false
      const directory = [
        { id: randomUUID(), kind: 'user', name: '李明' },
        { id: randomUUID(), kind: 'group', name: '采购组' }
      ]
      const now = new Date().toISOString()
      const send = {
        id: randomUUID(),
        version: 2,
        name: '订单逾期',
        test: false,
        createdAt: now,
        recipients: 2,
        success: 1,
        total: 3,
        status: 'partial'
      }
      const deliveryId = randomUUID()
      const attemptId = randomUUID()
      const channels = [{ channel: 'email', label: { en_US: 'Email', zh_Hans: '邮件' }, available: true }]
      let draft
      const preview = await startRemoteViewPreview(
        {
          workspaceRoot,
          component: {
            root: 'packages/server-ai/src/user-notification/remote-components/agent-outbox',
            runtime: 'react'
          },
          logStartup: false,
          hostContext: { locale: 'zh-Hans' },
          state: {},
          handleRequest({ type, query = {}, actionKey, input }) {
            if (type === 'executeAction') {
              actions.push({ actionKey, input })
              if (actionKey === 'save' && draft)
                return {
                  type: 'actionResult',
                  result: { success: false, failure: { kind: 'business', code: 'outbox_version_conflict' } }
                }
              if (actionKey === 'save')
                draft = {
                  id: randomUUID(),
                  rule: input.rule,
                  key: input.key,
                  choices: directory,
                  editedAt: now,
                  published: null,
                  active: null,
                  version: 1,
                  state: 'draft'
                }
              if (actionKey === 'publish')
                draft = { ...draft, version: 2, published: 2, active: draft.rule, state: 'active' }
              const data =
                actionKey === 'preview'
                  ? { recipients: 2, pending: 0, notice: draft.rule.notice, previous: null }
                  : { id: send.id }
              return { type: 'actionResult', result: { success: true, refresh: false, data } }
            }
            const { section, id } = query.parameters
            let data
            if (section === 'home')
              data = { item: { admin: admin && !switched, channels: admin && !switched ? channels : [] } }
            if (section === 'directory') data = { items: directory }
            if (section === 'types') data = id ? { item: draft } : { items: draft ? [draft] : [] }
            if (section === 'records') data = { items: switched ? [] : [send] }
            if (section === 'receipt')
              data = {
                item: {
                  ...send,
                  attempts: admin
                    ? [
                        {
                          id: randomUUID(),
                          channel: 'in_app',
                          userId: directory[0].id,
                          userName: '李明',
                          state: 'delivered',
                          readAt: now
                        },
                        {
                          id: randomUUID(),
                          channel: 'email',
                          userId: randomUUID(),
                          userName: '林欣',
                          state: 'unknown',
                          attemptId: randomUUID()
                        },
                        {
                          id: deliveryId,
                          channel: 'email',
                          userId: directory[0].id,
                          userName: '李明',
                          state: 'failed',
                          retry: true,
                          attemptId
                        }
                      ]
                    : [{ state: 'delivered' }]
                }
              }
            return { type: 'data', data }
          }
        },
        { port: 0 }
      )
      try {
        const page = await browser.newPage({ viewport: { width: 1210, height: 810 } })
        page.setDefaultTimeout(6000)
        const errors = []
        page.on('pageerror', (e) => errors.push(e.message))
        await page.goto(preview.url)
        const frame = page.frameLocator('#remote-view')
        const button = (name) => frame.getByRole('button', { name, exact: typeof name === 'string' })
        if (admin) {
          await button('新建类型').click()
          await frame.getByLabel('类型名称').fill('订单逾期')
          await frame.getByLabel('类型标识').fill('order_overdue')
          await frame.getByLabel(/何时发送/).fill('订单超过承诺交期且尚未交付时使用')
          await button('添加触发人').click()
          await button(/李明/).click()
          await button('完成').click()
          await button('添加收件人').click()
          await button(/采购组/).click()
          await button('完成').click()
          await button('站内通知').click()
          await frame.getByLabel('安全提示').fill('请进入采购工作台核对订单。')
          await page.setViewportSize({ width: 390, height: 820 })
          await checkWidth(frame, 'edit-narrow')
          await button('保存草稿').click()
          await button(/^订单逾期/).click()
          await button('预览并发布').click()
          await expect(frame.getByText(/预计收件人数/)).toBeVisible()
          assert.deepEqual(
            actions.map((a) => a.actionKey),
            ['save', 'preview']
          )
          assert.deepEqual(actions[0].input.rule.recipients, [
            { target: { kind: 'group', id: directory[1].id }, channels: ['in_app'] }
          ])
          await checkWidth(frame, 'publish-narrow')
          await button('确认发布').click()
          await expect(button(/^订单逾期/).getByText('已启用')).toBeVisible()
          await page.setViewportSize({ width: 1210, height: 810 })
          await checkWidth(frame, 'outbox-types')
          await button(/^订单逾期/).click()
          const edit = frame.getByLabel('安全提示')
          await edit.fill('尚未提交的修改')
          await button('保存草稿').click()
          await expect(frame.getByRole('alert')).toContainText('版本冲突')
          await expect(edit).toHaveValue('尚未提交的修改')
          await button('返回').last().click()
          await button('发送记录').click()
        } else {
          await expect(button('我的发送记录')).toBeVisible()
          await expect(button('通知类型')).toHaveCount(0)
          await expect(button('新建类型')).toHaveCount(0)
        }
        await button(/^订单逾期/).click()
        await expect(frame.getByText('投递详情')).toBeVisible()
        await expect(frame.getByText('站内已送达')).toBeVisible()
        if (admin) {
          await expect(button('重新尝试')).toHaveCount(1)
          await checkWidth(frame, 'outbox-send')
          await button('重新尝试').click()
          await button('确认重试此项').click()
          await expect
            .poll(() => actions.at(-1))
            .toEqual({ actionKey: 'retry', input: { sendId: send.id, attemptId, deliveryId } })
        } else {
          await expect(frame.locator('main')).not.toContainText('李明')
          await expect(button('重新尝试')).toHaveCount(0)
        }
        await page.setViewportSize({ width: 390, height: 820 })
        await expect(frame.getByText('站内已送达')).toBeVisible()
        await checkWidth(frame, admin ? 'send-mobile' : 'personal-mobile')
        await button('返回').click()
        await expect(button(/^订单逾期/)).toBeVisible()
        await button('刷新').click()
        await expect(button(/^订单逾期/)).toBeVisible()
        switched = true
        await page.evaluate(() =>
          window.XpertRemoteViewPreview.emitHostEvent({
            type: 'view.context.changed',
            data: { revision: 3, runtimeScope: { projectId: 'another-project' } }
          })
        )
        await expect(frame.getByText('暂无符合条件的发送记录')).toBeVisible()
        await expect(button('我的发送记录')).toBeVisible()
        await expect(button('通知类型')).toHaveCount(0)
        await expect(frame.locator('main')).not.toContainText('订单逾期')
        assert.deepEqual(errors, [])
      } finally {
        await preview.close()
        await browser.close()
      }
    }
  )
}

test('Managers configure project roles and preview against an authorized sample project', async () => {
  const browser = await chromium.launch()
  const actions = []
  let draft
  const projectId = randomUUID()
  const roleId = randomUUID()
  const now = new Date().toISOString()
  const directory = [{ id: roleId, kind: 'role', name: '平台管理员' }]
  const previewResult = {
    recipients: 3,
    projectName: '订单项目',
    projectRecipients: 3,
    fixedRecipients: 0,
    overlap: 1,
    pending: 0,
    notice: '请进入工作台核对订单。',
    previous: null
  }
  const preview = await startRemoteViewPreview(
    {
      workspaceRoot,
      component: {
        root: 'packages/server-ai/src/user-notification/remote-components/agent-outbox',
        runtime: 'react'
      },
      logStartup: false,
      hostContext: { locale: 'zh-Hans' },
      state: {},
      handleRequest({ type, query = {}, actionKey, input }) {
        if (type === 'executeAction') {
          actions.push({ actionKey, input })
          if (actionKey === 'save')
            draft = {
              id: randomUUID(),
              rule: input.rule,
              key: input.key,
              choices: directory,
              editedAt: now,
              published: null,
              active: null,
              version: 1,
              state: 'draft'
            }
          return {
            type: 'actionResult',
            result: {
              success: true,
              refresh: false,
              data: actionKey === 'preview' ? previewResult : { id: randomUUID() }
            }
          }
        }
        const { section } = query.parameters
        if (section === 'home') return { type: 'data', data: { item: { admin: true, channels: [] } } }
        if (section === 'directory') return { type: 'data', data: { items: directory } }
        if (section === 'projects') return { type: 'data', data: { items: [{ id: projectId, name: '订单项目' }] } }
        if (section === 'types')
          return { type: 'data', data: query.parameters.id ? { item: draft } : { items: draft ? [draft] : [] } }
        return { type: 'data', data: { items: [] } }
      }
    },
    { port: 0 }
  )
  try {
    const page = await browser.newPage({ viewport: { width: 1000, height: 800 } })
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(preview.url)
    const frame = page.frameLocator('#remote-view')
    const button = (name) => frame.getByRole('button', { name, exact: typeof name === 'string' })
    await button('新建类型').click()
    await frame.getByLabel('类型名称').fill('项目订单通知')
    await frame.getByLabel('类型标识').fill('project_orders')
    await frame.getByLabel(/何时发送/).fill('项目订单需要核对时发送')
    await frame.getByRole('radio', { name: '仅项目' }).click()
    await expect(frame.getByLabel('预览项目')).toBeVisible()
    await frame.getByRole('combobox', { name: '预览项目' }).click()
    await frame.getByRole('option', { name: '订单项目', exact: true }).click()
    await button('添加触发人').click()
    await button('项目编辑者').click()
    await button('完成').click()
    await button('添加收件人').click()
    await button('当前项目全体成员').click()
    await button(/平台管理员/).click()
    await button('完成').click()
    await frame.getByLabel('安全提示').fill('请进入工作台核对订单。')
    await page.setViewportSize({ width: 390, height: 820 })
    await checkWidth(frame, 'project-edit-narrow')
    await button('保存草稿').click()
    await button(/^项目订单通知/).click()
    await expect(frame.getByLabel('预览项目')).toBeVisible()
    await frame.getByRole('combobox', { name: '预览项目' }).click()
    await frame.getByRole('option', { name: '订单项目', exact: true }).click()
    await button('预览并发布').click()
    await expect(frame.getByText('示例项目 · 订单项目')).toBeVisible()
    assert.deepEqual(actions[0], {
      actionKey: 'save',
      input: {
        key: 'project_orders',
        version: 0,
        rule: {
          name: '项目订单通知',
          description: '项目订单需要核对时发送',
          notice: '请进入工作台核对订单。',
          scope: 'project',
          content: 'notice',
          triggers: [{ kind: 'project_role', role: 'editor' }],
          recipients: [
            { target: { kind: 'project_members' }, channels: null },
            { target: { kind: 'role', id: roleId }, channels: null }
          ],
          perHour: 10,
          maxRecipients: 50
        }
      }
    })
    assert.deepEqual(actions[1], {
      actionKey: 'preview',
      input: {
        key: 'project_orders',
        version: 1,
        previewProjectId: projectId,
        rule: {
          name: '项目订单通知',
          description: '项目订单需要核对时发送',
          notice: '请进入工作台核对订单。',
          scope: 'project',
          content: 'notice',
          triggers: [{ kind: 'project_role', role: 'editor' }],
          recipients: [
            { target: { kind: 'project_members' }, channels: null },
            { target: { kind: 'role', id: roleId }, channels: null }
          ],
          perHour: 10,
          maxRecipients: 50
        }
      }
    })
    assert.equal('previewProjectId' in actions[0].input, false)
    assert.deepEqual(errors, [])
  } finally {
    await preview.close()
    await browser.close()
  }
})
