import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium, expect } from '@playwright/test'
import { startRemoteViewPreview } from '../remote-view-preview/preview-host.mjs'

const workspaceRoot = resolve(import.meta.dirname, '../..')
const component = {
  root: 'packages/server-ai/src/knowledgebase/plugins/knowledge-workbench/remote-components/knowledge-workbench',
  runtime: 'react'
}
const output = process.env.KNOWLEDGE_E2E_OUTPUT ?? resolve(tmpdir(), 'knowledge-workbench')
const knowledgebases = [
  { id: 'company', name: '企业制度', documentNum: 32, graphEnabled: true },
  { id: 'team', name: '团队指南', documentNum: 0 }
]
const folder = { id: 'finance', name: '财务制度', isFolder: true }
const docs = [
  { id: 'templates', name: '报销模板', isFolder: true, chunkNum: 6 },
  { id: 'archive', name: '历史版本', isFolder: true, chunkNum: 4 },
  ...[
    '差旅报销管理办法.pdf',
    '费用报销审批流程.docx',
    '出差申请单.xlsx',
    '交通费用标准.pdf',
    '发票管理规范.pdf',
    '年度预算表.xlsx',
    '财务报销常见问题.docx'
  ].map((name, i) => ({
    id: 'd' + i,
    knowledgebaseId: 'company',
    name,
    isFolder: false,
    size: [2516582, 335872, 131072, 1153434, 962560, 1572864, 446464][i],
    updatedAt: new Date(Date.now() - i * 86400000).toISOString(),
    status: i === 4 ? 'running' : 'finish',
    fileUrl: 'https://example.invalid/' + i
  }))
]
const chunks = [
  '## 一、适用范围\n\n本办法适用于公司员工因公出差发生的交通、住宿及其他必要费用的报销。',
  '## 二、报销时限\n\n出差人员应在返程后 **10 个工作日** 内提交报销申请，并附出差审批单、行程单及相关发票。',
  '## 三、交通费用\n\n乘坐飞机、高铁等公共交通工具的费用，按实际发生金额及公司规定的标准报销。'
].map((pageContent, i) => ({ id: 'c' + i, pageContent, page: i === 0 ? 1 : 2 }))
const citation = { knowledgebaseId: 'company', documentId: 'd0', chunkId: 'c1' }

async function handleRequest(message, { state }) {
  if (message.type === 'requestData') {
    const { parameters, search } = message.query
    if (search === '旧请求') {
      state.waiting = true
      await state.gate
    }
    const id = parameters.knowledgebaseId || 'company'
    const document = docs.find((d) => d.id === parameters.documentId)
    const summary = {
      knowledgebases: state.empty ? [] : knowledgebases,
      activeKnowledgebaseId: state.empty ? undefined : id,
      breadcrumb: parameters.parentId ? [folder] : [],
      selectedDocument: document ? { document, chunks, totalChunks: 3 } : undefined
    }
    if (parameters.table === 'graph') summary.graph = { enabled: true, nodes: [], edges: [] }
    const items = state.empty || id === 'team' ? [] : [folder, ...docs].filter((d) => d.name.includes(search || ''))
    state.page = message.query.page
    return { type: 'data', data: { items, total: state.paged ? 32 : items.length, summary } }
  }
  if (message.type === 'invokeClientCommand') {
    state.commands.push(message)
    if (state.rejectSelection && message.commandKey === 'assistant.context.set') {
      return { type: 'clientCommandResult', result: { success: false } }
    }
  }
  if (message.type === 'executeAction' || message.type === 'executeFileAction') state.actions.push(message)
  return {
    type:
      message.type === 'executeAction'
        ? 'actionResult'
        : message.type === 'executeFileAction'
          ? 'fileActionResult'
          : 'clientCommandResult',
    data: { success: true }
  }
}

test('Assistant knowledge workbench supports document selection, citations and responsive previews', async () => {
  await mkdir(output, { recursive: true })
  const browser = await chromium.launch({ headless: true })
  const errors = []
  try {
    for (const scenario of ['light', 'dark', 'narrow', 'empty', 'editor']) {
      const editor = scenario === 'editor'
      const dark = scenario === 'dark'
      const empty = scenario === 'empty'
      const narrow = scenario === 'narrow'
      const preview = await startRemoteViewPreview(
        {
          workspaceRoot,
          component,
          logStartup: false,
          isolatedOrigin: true,
          state: { empty, commands: [], actions: [] },
          hostContext: {
            manifest: {
              clientCommands: [
                { key: 'workbench.file.open' },
                ...(editor || empty ? [] : [{ key: 'assistant.context.set' }])
              ]
            },
            locale: 'zh-Hans',
            theme: {
              mode: dark ? 'dark' : 'light',
              density: dark ? 'compact' : 'default',
              tokens: dark
                ? {
                    colorPrimary: '#99b9ff',
                    colorPrimaryForeground: '#18181b',
                    colorBackground: '#09090b',
                    colorForeground: '#fafafa',
                    colorCard: '#18181b',
                    colorCardForeground: '#fafafa',
                    colorBorder: '#3f3f46',
                    colorInput: '#3f3f46',
                    colorMuted: '#27272a',
                    colorMutedForeground: '#a1a1aa',
                    colorSecondary: '#27272a',
                    colorSecondaryForeground: '#fafafa',
                    colorPopover: '#18181b',
                    colorPopoverForeground: '#fafafa'
                  }
                : { colorPrimary: '#18181b', colorPrimaryForeground: '#ffffff' }
            },
            initialQuery: { parameters: empty ? {} : citation }
          },
          handleEvent(message, { state }) {
            if (message.type === 'notify') state.lastNotice = message.message
          },
          handleRequest
        },
        { port: 0 }
      )
      const page = await browser.newPage({ viewport: { width: narrow ? 390 : 1280, height: 900 } })
      page.on('pageerror', (e) => errors.push(e.message))
      page.setDefaultTimeout(5000)
      try {
        await page.goto(preview.url)
        const frame = page.frameLocator('#remote-view')
        const button = (name) => frame.getByRole('button', { name, exact: true })
        const screenshot = async () => {
          await page.mouse.move(1, 1)
          await page.waitForTimeout(300)
          await page.screenshot({ path: resolve(output, scenario + '.png') })
        }
        if (empty) {
          await expect(frame.getByText('当前助手尚未关联知识库')).toBeVisible()
          await expect(button('上传文档')).toHaveCount(0)
          await screenshot()
          continue
        }
        await expect(frame.locator('[data-chunk-id="c1"]')).toContainText('10 个工作日')
        await expect(frame.getByText('引用来源')).toBeVisible()
        if (editor) {
          await expect(frame.getByRole('button', { name: /选入对话/ })).toHaveCount(0)
          await expect(button('上传文档')).toBeVisible()
          await button('打开原文件').click()
          await expect.poll(() => preview.state.commands.at(-1)?.payload.id).toBe('d0')
          assert.ok(!preview.state.commands.some(({ commandKey }) => commandKey === 'assistant.context.set'))
          await screenshot()
          continue
        }
        await button('选入对话').click()
        await expect(frame.getByText('已选 1 篇')).toBeVisible()
        const selection = () =>
          preview.state.commands.filter((c) => c.commandKey === 'assistant.context.set').at(-1)?.payload.context
        await expect.poll(() => selection()?.documentIds).toEqual(['d0'])
        await screenshot()
        const colors = await frame
          .locator('main')
          .evaluate((el) => [getComputedStyle(el).backgroundColor, getComputedStyle(document.documentElement).fontSize])
        assert.deepEqual(colors, dark ? ['rgb(9, 9, 11)', '15px'] : ['rgb(255, 255, 255)', '16px'])
        const overflow = await frame.locator('main').evaluate((el) => el.scrollWidth - el.clientWidth)
        assert.ok(overflow <= 1, 'Unexpected horizontal overflow ' + overflow)
        await frame.getByRole('tab', { name: '原文' }).click()
        await expect(frame.locator('[data-chunk-id="c1"] pre')).toContainText('**10 个工作日**')
        await button('打开原文件').click()
        await expect.poll(() => preview.state.commands.at(-1)?.payload.id).toBe('d0')
        await button('选入对话').click()
        await expect.poll(() => selection()?.documentIds).toEqual([])
        if (scenario !== 'light') continue
        const sep = frame.getByRole('separator', { name: '调整预览宽度' })
        await sep.press('ArrowLeft')
        await expect(sep).toHaveAttribute('aria-valuenow', '44')
        await sep.dblclick()
        await expect(sep).toHaveAttribute('aria-valuenow', '46')
        const grip = await sep.boundingBox()
        await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2)
        await page.mouse.down()
        await page.mouse.move(grip.x + 80, grip.y + 30)
        await page.mouse.up()
        await expect.poll(async () => Number(await sep.getAttribute('aria-valuenow'))).toBeGreaterThan(46)
        await sep.dblclick()
        preview.state.paged = true
        await button('刷新').click()
        await button('下一页').click()
        await expect.poll(() => preview.state.page).toBe(2)
        await expect(button('下一页')).toBeDisabled()
        await button('上一页').click()
        await expect.poll(() => preview.state.page).toBe(1)
        preview.state.paged = false
        await frame.getByRole('button', { name: /财务制度/ }).click()
        await button('新建文件夹').click()
        await frame.getByRole('dialog').getByRole('textbox').fill('测试文件夹')
        await button('创建').click()
        await expect
          .poll(() => preview.state.actions.at(-1)?.input)
          .toMatchObject({ name: '测试文件夹', knowledgebaseId: 'company', parentId: 'finance' })
        await frame
          .locator('input[type=file]')
          .setInputFiles({ name: 'demo.txt', mimeType: 'text/plain', buffer: Buffer.from('sample') })
        await expect.poll(() => preview.state.actions.at(-1)?.actionKey).toBe('upload_document')
        await button('管理知识库').click()
        await expect
          .poll(() => preview.state.commands.at(-1)?.payload)
          .toEqual({ target: 'knowledgebase.documents', knowledgebaseId: 'company' })
        const search = frame.getByRole('searchbox')
        await search.fill('不存在的文档')
        await expect(frame.getByText('未找到匹配的文档')).toBeVisible()
        await search.fill('报销')
        await expect(frame.getByText('差旅报销管理办法.pdf', { exact: true })).toBeVisible()
        await frame.getByRole('tab', { name: '知识图谱' }).click()
        await expect(frame.getByText('暂无图谱数据')).toBeVisible()
        await page.evaluate(
          (target) => window.XpertRemoteViewPreview.emitHostEvent({ type: 'assistant.citation.open', data: target }),
          citation
        )
        await expect(frame.getByText('引用来源')).toBeVisible()
        await expect(search).toHaveValue('')
        preview.state.rejectSelection = true
        await button('选入对话').click()
        await expect.poll(() => preview.state.lastNotice).toContain('未能更新对话')
        await expect(button('选入对话')).toHaveAttribute('aria-pressed', 'false')
        preview.state.rejectSelection = false
        await button('选入对话').click()
        await expect(button('选入对话')).toHaveAttribute('aria-pressed', 'true')
        let release
        preview.state.gate = new Promise((resolve) => {
          release = resolve
        })
        await search.fill('旧请求')
        await expect.poll(() => preview.state.waiting).toBe(true)
        await frame.getByRole('combobox').click()
        await frame.getByRole('option', { name: '团队指南' }).click()
        await expect(frame.getByText('暂无文档')).toBeVisible()
        await expect.poll(() => selection()).toMatchObject({ knowledgebaseId: 'team', documentIds: [] })
        release()
        await page.waitForTimeout(150)
        await expect(frame.getByText('暂无文档')).toBeVisible()
        await expect(frame.getByText('引用来源')).toHaveCount(0)
        await expect(frame.getByRole('tab', { name: '知识图谱' })).toHaveCount(0)
        // Reapplying the host theme must not replay the original citation after a manual KB switch.
        await page.evaluate((target) => {
          document.querySelector('#remote-view').contentWindow.postMessage(
            {
              channel: 'xpertai.remote_component',
              protocolVersion: 1,
              instanceId: 'remote-view-preview',
              type: 'init',
              locale: 'zh-Hans',
              initialQuery: { parameters: target },
              manifest: { clientCommands: [{ key: 'assistant.context.set' }] },
              theme: { mode: 'light', density: 'compact' }
            },
            '*'
          )
        }, citation)
        await expect.poll(() => frame.locator('html').evaluate((el) => getComputedStyle(el).fontSize)).toBe('15px')
        await expect(frame.getByRole('combobox')).toContainText('团队指南')
        await expect(frame.getByText('暂无文档')).toBeVisible()
      } catch (e) {
        await page.screenshot({ path: resolve(output, scenario + '-failure.png') })
        throw e
      } finally {
        await page.close()
        await preview.close()
      }
    }
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
  }
})
