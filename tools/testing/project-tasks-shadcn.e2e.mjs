import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import test from 'node:test'
import { chromium, expect } from '@playwright/test'
import { startRemoteViewPreview } from '../remote-view-preview/preview-host.mjs'
import { assertAttachedTabIndicator } from './tab-underline-assertions.mjs'
process.env.TASKS_PREVIEW_SCENARIO = 'pipeline-managed'
const { default: config } =
  await import('../../packages/server-ai/src/xpert-project/remote-components/project-tasks/preview.config.mjs')

const root = resolve(import.meta.dirname, '../..')
const viewRoot = resolve(root, 'packages/server-ai/src/xpert-project/remote-components/project-tasks')
const output = process.env.PROJECT_TASKS_E2E_OUTPUT ?? resolve(tmpdir(), 'project-tasks-shadcn')
execFileSync(process.execPath, [resolve(viewRoot, 'build.mjs'), '--check'], { cwd: root, stdio: 'pipe' })

test('searches tasks across tabs and selects a pipeline beyond the first catalog page', async () => {
  const state = structuredClone(config.state)
  const first = { ...state.pipeline.instance, title: '验收单 1040' }
  const target = { ...first, id: randomUUID(), title: '验收单 2087' }
  state.graph.tasks = [first, target].map((item, index) => ({
    ...state.graph.tasks[0],
    id: String(index),
    title: 'prepare',
    pipelineInstanceId: item.id,
    pipelineInstanceTitle: item.title
  }))
  const graphReads = []
  const preview = await startRemoteViewPreview(
    {
      ...config,
      state,
      logStartup: false,
      async handleRequest(message, context) {
        if (message.actionKey === 'pipeline-list') {
          const items = [first, target].filter((item) => item.title.includes(message.input.search ?? ''))
          const offset = message.input.after ? items.findIndex((item) => item.id === message.input.after) + 1 : 0
          return {
            data: {
              success: true,
              data: { items: items.slice(offset, offset + 1), next: items[offset + 1] ? items[offset].id : null }
            }
          }
        }
        if (message.actionKey === 'pipeline-graph') {
          graphReads.push(message.input.instanceId)
          context.state.pipeline.instance = [first, target].find((item) => item.id === message.input.instanceId)
        }
        return config.handleRequest(message, context)
      }
    },
    { port: 0 }
  )
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage()
    await page.goto(preview.url)
    const frame = page.frameLocator('#remote-view')
    await frame.getByRole('tab', { name: '全部任务', exact: true }).click()
    await frame.getByRole('textbox', { name: /搜索任务/ }).fill('2087')
    for (const name of ['全部任务', '任务树', '甘特图', '状态看板']) {
      await frame.getByRole('tab', { name, exact: true }).click()
      await expect(frame.locator('footer')).toContainText('1 / 2')
    }
    await frame.getByRole('textbox', { name: /搜索任务/ }).fill('')
    await frame.getByRole('button', { name: '筛选', exact: true }).click()
    await frame.getByRole('combobox', { name: '流水线实例', exact: true }).click()
    const taskSearch = frame.getByPlaceholder('搜索流水线实例名')
    await taskSearch.fill('2087')
    await frame.getByRole('option', { name: /验收单 2087/ }).click()
    await expect(frame.getByRole('combobox', { name: '流水线实例', exact: true })).toHaveText(target.title)
    await frame.getByRole('combobox', { name: '流水线实例', exact: true }).press('Escape')
    await frame.getByRole('tab', { name: '任务树', exact: true }).click()
    await expect(frame.locator('footer')).toContainText('1 / 2')
    await frame.getByRole('tab', { name: '流水线', exact: true }).click()
    const trigger = frame.getByRole('combobox', { name: '切换流水线', exact: true })
    await trigger.click()
    const input = frame.getByPlaceholder('搜索流水线实例名')
    await input.fill('不存在')
    await expect(frame.getByText('没有匹配的流水线实例')).toBeVisible()
    await input.fill('验收单')
    await frame.getByRole('option', { name: '加载更多' }).click()
    const option = frame.getByRole('option', { name: /验收单 2087/ })
    await expect(option).toBeVisible()
    await option.click()
    await expect(input).toBeHidden()
    await expect(trigger).toHaveText(target.title)
    await expect.poll(() => graphReads.at(-1)).toBe(target.id)
    await trigger.click()
    await expect(input).toHaveValue('')
    await expect(input).toBeFocused()
    await input.press('Escape')
    await expect(trigger).toBeFocused()
  } finally {
    await browser.close()
    await preview.close()
  }
})

test('groups tasks by pipeline stage from the compact menu in Gantt, tree and list', async () => {
  const state = structuredClone(config.state)
  const longName = '本地验收 delivery-maintainer/version-service-' + 'abcdef'.repeat(12)
  const instance = { pipelineInstanceId: state.pipeline.instance.id, pipelineInstanceTitle: '订单 ' + longName }
  const stages = [
    { key: 'intake', label: '接单', order: 0 },
    { key: 'supply', label: '采购 ' + longName, order: 10 }
  ]
  const task = (id, title, stage, fields = {}) => ({
    ...state.graph.tasks[0],
    ...instance,
    id,
    title,
    parentTaskId: null,
    predecessorIds: [],
    pipelineStages: [stages[stage]],
    ...fields
  })
  state.graph.tasks = [
    task('receipt', '记录人工决定与回执', 1, { pipelineApprovalTaskId: 'gate' }),
    task('gate', '采购负责人确认供应', 1),
    task('check', '提取合同要求', 0)
  ]
  const preview = await startRemoteViewPreview({ ...config, state, logStartup: false }, { port: 0 })
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 760, height: 850 } })
    await page.goto(preview.url)
    const frame = page.frameLocator('#remote-view')
    for (const name of ['甘特图', '任务树', '全部任务']) {
      await frame.getByRole('tab', { name, exact: true }).click()
      await frame.getByRole('button', { name: '更多操作' }).click()
      await frame.getByRole('menuitem', { name: /分组/ }).press('ArrowRight')
      await frame.getByRole('menuitemradio', { name: '按流水线阶段分组' }).click()
      await expect(frame.getByTitle('接单', { exact: true })).toBeVisible()
      const nameColumn = frame.getByRole('columnheader').first()
      const resize = nameColumn.getByRole('separator')
      await resize.press('Shift+ArrowLeft')
      const bounds = await nameColumn.boundingBox()
      const stage = frame.getByTitle(stages[1].label, { exact: true })
      for (const title of [instance.pipelineInstanceTitle, stages[1].label]) {
        const heading = frame.getByTitle(title, { exact: true })
        const box = await heading.boundingBox()
        assert.ok(box && bounds && box.x >= bounds.x && box.x + box.width <= bounds.x + bounds.width + 1, name)
        const clipped = await heading
          .getByText(title, { exact: true })
          .evaluate((el) => getComputedStyle(el).textOverflow === 'ellipsis' && el.scrollWidth > el.clientWidth)
        assert.ok(clipped, name)
      }
      await resize.press('Home')
      await stage.click()
      await expect(frame.getByRole('button', { name: '记录人工决定与回执', exact: true })).toHaveCount(0)
      await stage.click()
      await expect(frame.getByRole('button', { name: '记录人工决定与回执', exact: true })).toBeVisible()
      await expect(frame.locator('footer')).toContainText('3 / 3')
    }
    await page.setViewportSize({ width: 2200, height: 900 })
    await frame.getByRole('tab', { name: '甘特图', exact: true }).click()
    const groupBy = frame.getByRole('combobox', { name: '分组', exact: true })
    await groupBy.click()
    await frame.getByRole('option', { name: /任务层级/ }).click()
    await expect(frame.getByTitle(stages[1].label, { exact: true })).toHaveCount(0)
    await groupBy.click()
    await frame.getByRole('option', { name: /按流水线阶段分组/ }).click()
    await expect(frame.getByTitle(stages[1].label, { exact: true })).toBeVisible()
  } finally {
    await browser.close()
    await preview.close()
  }
})

test('preserves task collapse behavior across grouping and filtering', async (t) => {
  const state = structuredClone(config.state)
  for (const task of state.graph.tasks) {
    task.pipelineInstanceId = state.pipeline.instance.id
    task.pipelineInstanceTitle = '知识库升级'
    task.pipelineStages = [{ key: 'prepare', label: '准备阶段', order: 0 }]
  }
  const preview = await startRemoteViewPreview({ ...config, state, logStartup: false }, { port: 0 })
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 2000, height: 900 } })
    await page.goto(preview.url)
    const frame = page.frameLocator('#remote-view')
    const button = (name) => frame.getByRole('button', { name, exact: true })
    const chooseGrouping = async (name) => {
      await frame.getByRole('combobox', { name: '分组', exact: true }).click()
      await frame.getByRole('option', { name: new RegExp(name) }).click()
    }
    await frame.getByRole('tab', { name: '任务树', exact: true }).click()

    await t.test('keeps hierarchy and pipeline-stage collapse independent in both directions', async () => {
      await button('折叠 资料整理').click()
      await chooseGrouping('按流水线阶段分组')
      await button('展开全部').click()
      await expect(button('导入服务文档')).toBeVisible()
      const stage = frame.getByTitle('准备阶段', { exact: true })
      await stage.click()
      await chooseGrouping('任务层级')
      await expect(button('导入服务文档')).toHaveCount(0)
      await button('展开全部').click()
      await expect(button('导入服务文档')).toBeVisible()
      await chooseGrouping('按流水线阶段分组')
      await expect(stage).toHaveAttribute('aria-expanded', 'false')
    })

    await t.test('collapses the entire task hierarchy when a search hides other branches', async () => {
      await chooseGrouping('任务层级')
      await button('展开全部').click()
      const search = frame.getByRole('textbox', { name: /搜索任务/ })
      await expect(button('规划知识分类')).toBeVisible()
      await search.fill('资料整理')
      await expect(button('知识内容编排')).toHaveCount(0)
      await button('折叠全部').click()
      await search.fill('')
      await expect(button('展开 资料整理')).toBeVisible()
      await expect(button('展开 知识内容编排')).toBeVisible()
      await expect(button('规划知识分类')).toHaveCount(0)
      await button('展开 知识内容编排').click()
      await expect(button('规划知识分类')).toBeVisible()
    })
  } finally {
    await browser.close()
    await preview.close()
  }
})

test('a pending human decision appears above node details and requires an explicit submission', async () => {
  await mkdir(output, { recursive: true })
  const browser = await chromium.launch({ headless: true })
  try {
    for (const canEdit of [true, false]) {
      const state = structuredClone(config.state)
      state.pipeline.permissions = { canEdit, canManage: canEdit }
      const gate = state.pipeline.nodes.find((node) => node.projection.key === 'approval')
      const submitted = []
      const preview = await startRemoteViewPreview(
        {
          ...config,
          state,
          logStartup: false,
          hostContext: {
            ...config.hostContext,
            initialQuery: {
              parameters: {
                initialTab: 'pipeline',
                pipelineInstanceId: state.pipeline.instance.id,
                pipelineNodeId: gate.id
              }
            }
          },
          async handleRequest(message, context) {
            if (message.actionKey === 'pipeline-decision') submitted.push(message.input)
            return config.handleRequest(message, context)
          }
        },
        { port: 0 }
      )
      const page = await browser.newPage({ viewport: { width: 390, height: 700 } })
      try {
        await page.goto(preview.url)
        const dialog = page.frameLocator('#remote-view').getByRole('dialog', { name: gate.projection.title })
        const todo = dialog.getByRole('region', { name: '等待人工审批' })
        await expect(todo.getByRole('heading')).toBeInViewport()
        await expect(dialog.getByRole('tabpanel').first().locator('section').first()).toHaveAccessibleName(
          '等待人工审批'
        )
        await expect(todo.getByRole('button', { name: '查看证据 1' })).toBeVisible()
        const submit = todo.getByRole('button', { name: '提交审批结果' })
        if (canEdit) {
          await expect(submit).toBeDisabled()
          const approve = todo.getByRole('radio', { name: '确认归档' })
          await expect(approve).not.toBeChecked()
          await expect(todo.getByRole('radio', { name: '退回，等待新版本' })).toBeVisible()
          await page.screenshot({ path: resolve(output, 'approval-narrow.png'), animations: 'disabled' })
          await approve.click()
          await expect(approve).toBeChecked()
          assert.equal(submitted.length, 0)
          await submit.click()
          await expect(todo).toHaveCount(0)
          assert.equal(submitted.length, 1)
          assert.equal(submitted[0].outcome, 'publish')
        } else {
          await expect(todo).toContainText('当前项目为只读')
          await expect(submit).toBeDisabled()
          const options = todo.getByRole('radio')
          await expect(options).toHaveCount(2)
          for (const option of await options.all()) await expect(option).toBeDisabled()
          assert.equal(submitted.length, 0)
        }
      } finally {
        await page.close()
        await preview.close()
      }
    }
  } finally {
    await browser.close()
  }
})

test('approval and evidence tabs display structured values and render only named Markdown fields', async () => {
  const state = structuredClone(config.state)
  const attention = state.pipeline.attentions[0]
  const gate = state.pipeline.nodes.find((node) => node.id === attention.nodeInstanceId)
  gate.projection.evidence = attention.inputEvidence
  const evidence = {
    checks: [{ label: '**原文**', counts: [0, false, null] }],
    summary: '## 核验结论\n\n已核对 **四份资料**。',
    markdown: '- 复核签字\n- 确认版本',
    versions: []
  }
  const preview = await startRemoteViewPreview(
    {
      ...config,
      state,
      logStartup: false,
      hostContext: {
        ...config.hostContext,
        initialQuery: {
          parameters: {
            initialTab: 'pipeline',
            pipelineInstanceId: state.pipeline.instance.id,
            pipelineNodeId: gate.id
          }
        }
      },
      async handleRequest(message, context) {
        if (message.actionKey === 'pipeline-evidence') return { data: { success: true, data: evidence } }
        return config.handleRequest(message, context)
      }
    },
    { port: 0 }
  )
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 700 } })
    await page.goto(preview.url)
    const dialog = page.frameLocator('#remote-view').getByRole('dialog', { name: gate.projection.title })
    for (const tab of ['概览', '证据版本']) {
      await dialog.getByRole('tab', { name: new RegExp(tab) }).click()
      await dialog.getByRole('button', { name: /^查看证据/ }).click()
      const content = dialog.getByRole('region', { name: '证据内容' })
      await expect(content.locator('dt').first()).toHaveText('摘要')
      await expect(content.getByRole('heading', { name: '核验结论' })).toBeVisible()
      await expect(content.locator('strong')).toHaveText('四份资料')
      await expect(content.locator('ul > li')).toHaveText(['复核签字', '确认版本'])
      await expect(content.locator('ol dl dt')).toHaveText(['label', 'counts'])
      await expect(content.locator('ol ol > li')).toHaveText(['0', 'false', 'null'])
      await expect(content.getByText('**原文**', { exact: true })).toBeVisible()
      await expect(content.getByText('[]', { exact: true })).toBeVisible()
    }
  } finally {
    await browser.close()
    await preview.close()
  }
})

test('board toolbar, column header and cards follow the host density and root font size', async () => {
  const browser = await chromium.launch({ headless: true })
  let previous
  try {
    for (const [density, fontSize] of [
      ['default', '16px'],
      ['compact', '16px'],
      ['compact', '14px']
    ]) {
      const theme = { density, tokens: { densityRootFontSize: fontSize } }
      const preview = await startRemoteViewPreview(
        { ...config, logStartup: false, hostContext: { ...config.hostContext, theme } },
        { port: 0 }
      )
      const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
      try {
        await page.goto(preview.url)
        const frame = page.frameLocator('#remote-view')
        await frame.getByRole('tab', { name: '状态看板', exact: true }).click()
        const card = frame.getByRole('article', { name: '完善常见问题解答', exact: true })
        await expect(card.getByRole('button')).toHaveCount(3)
        const heights = await card.evaluate((element) => ({
          toolbar: document.querySelector('[role=toolbar]').offsetHeight,
          header: element.closest('section').querySelector('header').offsetHeight,
          card: element.offsetHeight
        }))
        if (previous) {
          for (const part of ['toolbar', 'header', 'card']) {
            assert.ok(heights[part] < previous[part], `${density} ${fontSize} · ${part}`)
          }
        }
        previous = heights
        await page.setViewportSize({ width: 390, height: 640 })
        const toolbar = frame.getByRole('toolbar')
        for (const surface of [toolbar, card]) {
          assert.ok(await surface.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
        }
        await card.getByRole('button', { name: '完善常见问题解答', exact: true }).click()
        await expect(frame.getByRole('dialog')).toBeVisible()
      } finally {
        await page.close()
        await preview.close()
      }
    }
  } finally {
    await browser.close()
  }
})

test('built Project tasks uses standard dialogs with host themes, scrolling and native controls', async () => {
  await mkdir(output, { recursive: true })
  const browser = await chromium.launch({ headless: true })
  const errors = []
  try {
    for (const scenario of [
      { name: 'light', mode: 'light', width: 1280, height: 900, radius: '12px' },
      { name: 'dark', mode: 'dark', width: 1280, height: 900, radius: '20px' },
      { name: 'narrow', mode: 'light', width: 390, height: 640, radius: '12px' }
    ]) {
      const dark = scenario.mode === 'dark'
      const state = structuredClone(config.state)
      const node = state.pipeline.nodes.find((item) => item.projection.nodeKey === 'source')
      const theme = {
        mode: scenario.mode,
        density: dark ? 'compact' : 'default',
        tokens: {
          ...config.hostContext.theme.tokens,
          radiusLg: scenario.radius,
          densityRootFontSize: dark ? '14px' : '16px',
          colorBackground: dark ? '#09090b' : '#ffffff',
          colorPopover: dark ? '#09090b' : '#ffffff',
          colorForeground: dark ? '#fafafa' : '#18181b',
          colorMuted: dark ? '#27272a' : '#f4f4f5',
          colorMutedForeground: dark ? '#a1a1aa' : '#71717a',
          colorBorder: dark ? '#3f3f46' : '#e4e4e7',
          colorInput: dark ? '#3f3f46' : '#e4e4e7'
        }
      }
      const preview = await startRemoteViewPreview(
        {
          ...config,
          state,
          logStartup: false,
          hostContext: {
            ...config.hostContext,
            theme,
            initialQuery: {
              parameters: {
                initialTab: 'pipeline',
                pipelineInstanceId: state.pipeline.instance.id,
                pipelineNodeId: node.id
              }
            }
          }
        },
        { port: 0 }
      )
      const page = await browser.newPage({ viewport: { width: scenario.width, height: scenario.height } })
      page.setDefaultTimeout(10000)
      page.on('pageerror', (error) => errors.push(error.message))
      try {
        await page.goto(preview.url)
        const frame = page.frameLocator('#remote-view')
        const dialog = frame.getByRole('dialog', { name: node.projection.title, exact: true })
        await expect(dialog).toBeVisible()
        const metrics = await dialog.evaluate((element) => {
          const style = getComputedStyle(element)
          const bounds = element.getBoundingClientRect()
          return {
            background: style.backgroundColor,
            border: style.borderColor,
            radius: style.borderRadius,
            padding: parseFloat(style.paddingTop),
            x: bounds.x,
            y: bounds.y,
            right: bounds.right,
            bottom: bounds.bottom,
            width: innerWidth,
            height: innerHeight,
            header: !!element.querySelector('[data-slot="dialog-header"]'),
            footer: !!element.querySelector('[data-slot="dialog-footer"]')
          }
        })
        assert.equal(metrics.background, dark ? 'rgb(9, 9, 11)' : 'rgb(255, 255, 255)')
        assert.equal(metrics.border, dark ? 'rgb(63, 63, 70)' : 'rgb(228, 228, 231)')
        assert.ok(Math.abs(parseFloat(metrics.radius) - parseFloat(scenario.radius) * 1.4) < 0.1)
        assert.ok(metrics.padding > 0 && metrics.header && metrics.footer)
        assert.ok(
          metrics.x >= 0 && metrics.y >= 0 && metrics.right <= metrics.width && metrics.bottom <= metrics.height
        )
        await dialog.getByRole('button', { name: '版本与技术详情', exact: true }).click()
        await expect(dialog.getByRole('button', { name: '版本与技术详情', exact: true })).toHaveAttribute(
          'aria-expanded',
          'true'
        )
        await dialog.getByRole('tab', { name: /^执行记录/ }).click()
        await expect(dialog.getByRole('tab', { name: /^执行记录/ })).toHaveAttribute('aria-selected', 'true')
        await dialog.getByRole('tab', { name: '概览', exact: true }).click()
        await dialog.getByText('版本状态', { exact: true }).scrollIntoViewIfNeeded()
        await expect(dialog.getByText('版本状态', { exact: true })).toBeInViewport({ ratio: 1 })
        await page.screenshot({ path: resolve(output, `${scenario.name}-node.png`) })
        await dialog.getByRole('button', { name: 'Close', exact: true }).press('Escape')
        await expect(dialog).toHaveCount(0)

        // Keep visibility and divider alignment in the same regression check.
        for (const name of ['全部任务', '任务树', '甘特图', '状态看板', '流水线']) {
          const tab = frame.getByRole('tab', { name, exact: true })
          await tab.click()
          await assertAttachedTabIndicator(tab)
        }
        const stage = frame.getByRole('tab', { name: '阶段泳道', exact: true })
        await stage.focus()
        await stage.press('ArrowRight')
        const timeline = frame.getByRole('tab', { name: '执行时间轴', exact: true })
        await expect(timeline).toBeFocused()
        await expect(timeline).toHaveAttribute('aria-selected', 'true')
        await assertAttachedTabIndicator(frame.getByRole('tab', { name: '流水线', exact: true }))
        await timeline.press('ArrowLeft')
        await expect(stage).toHaveAttribute('aria-selected', 'true')
        await page.screenshot({ path: resolve(output, `${scenario.name}-tabs.png`) })

        // Native checkbox state must still feed the same configuration payload.
        await frame.getByRole('button', { name: '配置流水线', exact: true }).click()
        const settings = frame.getByRole('dialog', { name: '配置流水线', exact: true })
        await expect(settings).toBeVisible()
        await settings.getByRole('combobox', { name: '选择模板', exact: true }).click()
        await frame.getByRole('option', { name: /^技术资料审核/ }).click()
        await settings.getByRole('combobox', { name: '技术分析智能体', exact: true }).click()
        await frame.getByRole('option', { name: /^技术资料分析助手/ }).click()
        const sourceRequired = settings.getByRole('checkbox', { name: '要求提供来源引用', exact: true })
        await expect(sourceRequired).toBeChecked()
        await sourceRequired.uncheck()
        await expect(sourceRequired).not.toBeChecked()
        await sourceRequired.check()
        await expect(sourceRequired).toBeChecked()
        await sourceRequired.uncheck()
        await settings.getByRole('button', { name: '保存配置', exact: true }).click()
        await expect(settings.getByRole('status')).toContainText('配置已保存')
        assert.equal(preview.state.bindings.length, 1)
        assert.equal(preview.state.bindings[0].configuration.binding.parameters.requireReferences, false)
        await page.screenshot({ path: resolve(output, `${scenario.name}-settings.png`) })
        await settings.getByRole('button', { name: 'Close', exact: true }).click()
        await expect(settings).toHaveCount(0)
        await expect(frame.getByRole('button', { name: '配置流水线', exact: true })).toBeFocused()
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
