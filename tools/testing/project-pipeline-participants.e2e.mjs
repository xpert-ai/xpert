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
const output = process.env.PIPELINE_PARTICIPANTS_E2E_OUTPUT ?? resolve(tmpdir(), 'pipeline-participants-e2e')
const renderer = await build({
  entryPoints: [resolve(root, 'packages/plugin-sdk/src/lib/view-extension/remote-component-html.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  write: false
})
const renderers = await import(
  `data:text/javascript;base64,${Buffer.from(renderer.outputFiles[0].contents).toString('base64')}`
)
execFileSync(process.execPath, [resolve(config.component.root, 'build.mjs'), '--check'], { cwd: root, stdio: 'pipe' })
const reviewer = '11111111-1111-4111-8111-111111111111'

async function verifyCanvasZoom(frame, page, scenario, graph) {
  const zh = scenario.locale.startsWith('zh')
  const reset = frame.getByRole('button', { name: zh ? '恢复 100%' : 'Reset to 100%', exact: true })
  const heading = frame.locator('[data-scroll-pan-ignore][aria-label]').filter({
    has: frame.getByText('Skill Engineering', { exact: true })
  })
  const title = graph.nodes.find((node) => node.projection.nodeKey === 'analysis').projection.title
  const node = frame.getByRole('button').filter({ has: frame.locator(`span[title="${title}"]`) })
  const measure = async () => {
    const geometry = await heading.evaluate((element) => {
      const column = element.parentElement
      const name = [...element.querySelectorAll('span')].find((item) => item.textContent === 'Skill Engineering')
      const box = (item) => {
        const { width, height, y } = item.getBoundingClientRect()
        return { width, height, y }
      }
      return {
        column: box(column),
        title: box(element.querySelector('button')),
        name: box(name),
        avatar: box(name.previousElementSibling)
      }
    })
    return { ...geometry, node: await node.boundingBox() }
  }
  await reset.click()
  await expect(reset).toHaveText('100%')
  const original = await measure()
  for (const percent of [50, 20, 150]) {
    await reset.click()
    const control = frame.getByRole('button', {
      name: percent < 100 ? (zh ? '缩小' : 'Zoom out') : zh ? '放大' : 'Zoom in',
      exact: true
    })
    for (let count = 0; count < Math.abs(percent - 100) / 10; count++) await control.click()
    await expect(reset).toHaveText(`${percent}%`)
    const scaled = await measure()
    for (const key of ['column', 'title', 'name', 'avatar', 'node']) {
      for (const dimension of ['width', 'height']) {
        assert.ok(
          Math.abs(scaled[key][dimension] - (original[key][dimension] * percent) / 100) < 2,
          `${scenario.name}: ${key} ${dimension} must follow ${percent}% canvas zoom`
        )
      }
    }
    assert.ok(
      Math.abs(scaled.node.y - scaled.column.y - ((original.node.y - original.column.y) * percent) / 100) < 2,
      'lane heading and node must retain their relative vertical alignment'
    )
    if (percent === 20) await page.screenshot({ path: resolve(output, `${scenario.name}-zoom-20.png`) })
  }
  await frame.getByRole('button', { name: zh ? '适应全图' : 'Fit to view', exact: true }).click()
  const viewport = frame.locator('div.overflow-auto.overscroll-contain').filter({ has: heading })
  await expect
    .poll(() =>
      viewport.evaluate(
        (element) => element.scrollWidth <= element.clientWidth + 1 && element.scrollHeight <= element.clientHeight + 1
      )
    )
    .toBe(true)
}

for (const scenario of [
  { name: 'zh-light', locale: 'zh-Hans', mode: 'light', width: 1280 },
  { name: 'en-dark', locale: 'en-US', mode: 'dark', width: 1280 },
  { name: 'zh-narrow', locale: 'zh-Hans', mode: 'light', width: 390 }
]) {
  test(`responsibilities and scoped configuration: ${scenario.name}`, async () => {
    await mkdir(output, { recursive: true })
    const state = structuredClone(config.state),
      graph = state.pipeline
    graph.permissions = { canEdit: true, canManage: true }
    graph.definition.lanes.push(
      { key: 'service', roleKey: 'service', label: '评测服务', order: 2 },
      { key: 'runtime', roleKey: 'runtime', label: '外部执行', order: 3 }
    )
    graph.definition.roles.push(
      { key: 'service', allowedKinds: ['service'] },
      { key: 'runtime', allowedKinds: ['runtime_binding'] }
    )
    graph.nodes.find((n) => n.projection.nodeKey === 'source').projection.laneKey = 'service'
    graph.nodes.find((n) => n.projection.nodeKey === 'verify').projection.laneKey = 'runtime'
    const subject = (key, roleKey, kind, nodeKeys, name) => ({
      key,
      roleKey,
      kind,
      nodeKeys,
      source: 'domain',
      state: 'ready',
      requiredAt: 'before_node',
      issues: [],
      participants: [{ id: key, name, available: true }]
    })
    graph.responsibilities = {
      participants: [
        subject('assistant', 'research', 'assistant', ['analysis'], 'Skill Engineering'),
        subject('service', 'service', 'service', ['source'], 'Evaluation Service'),
        subject('runtime', 'runtime', 'runtime_binding', ['verify'], 'Sandbox Worker'),
        {
          ...subject('review', 'reviewer', 'human', ['approval'], ''),
          label: '审核负责人',
          state: 'missing',
          participants: [],
          issues: ['请选择具有审核权限的独立审核人。'],
          configuration: {
            revision: 'fixture-revision',
            scope: 'current_round',
            mode: 'inherit',
            selectedIds: [],
            choices: [{ id: reviewer, name: 'Reviewer C', available: true }],
            multiple: false,
            canEdit: true
          }
        }
      ],
      results: [{ nodeKey: 'source', status: 'negative', label: '评测未通过', description: '执行完成，检查未通过' }]
    }
    const actions = [],
      errors = []
    const dark = scenario.mode === 'dark'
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
          theme: {
            mode: scenario.mode,
            tokens: dark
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
                  colorSecondaryForeground: '#fafafa',
                  colorSuccess: '#34d399',
                  colorWarning: '#fbbf24',
                  colorDestructive: '#f87171',
                  colorInfo: '#60a5fa'
                }
              : config.hostContext.theme.tokens
          }
        },
        handleRequest(message, context) {
          if (message.type === 'executeAction' && message.actionKey === 'pipeline-participant-configure') {
            actions.push(message.input)
            const participant = context.state.pipeline.responsibilities.participants.find((p) => p.key === 'review')
            participant.configuration = {
              ...participant.configuration,
              revision: 'saved-revision',
              mode: 'explicit',
              selectedIds: [reviewer]
            }
            participant.state = 'ready'
            participant.participants = [{ id: reviewer, name: 'Reviewer C', available: true }]
            participant.issues = []
            context.state.pipeline.cursor = 'saved'
            return { data: { success: true, data: { accepted: true } } }
          }
          return config.handleRequest(message, context)
        }
      },
      { port: 0 }
    )
    const browser = await chromium.launch({ headless: true })
    const page = await browser.newPage({ viewport: { width: scenario.width, height: 1000 } })
    page.on('pageerror', (error) => errors.push(error.message))
    const zh = scenario.locale.startsWith('zh')
    try {
      page.setDefaultTimeout(8000)
      await page.goto(preview.url)
      const frame = page.frameLocator('#remote-view')
      await frame.getByRole('tab', { name: zh ? '流水线' : 'Pipelines', exact: true }).click()
      await expect(frame.getByRole('button', { name: zh ? '执行分工' : 'Responsibilities', exact: true })).toBeVisible()
      for (const type of [
        'Assistant',
        zh ? '系统服务' : 'System service',
        zh ? '人工' : 'Human',
        zh ? '外部运行时' : 'External runtime'
      ]) {
        const badge = frame.getByText(type, { exact: true }).first()
        await expect(badge).toBeVisible()
        assert.equal(await badge.evaluate((el) => el.classList.contains('sr-only')), true)
      }
      await verifyCanvasZoom(frame, page, scenario, graph)
      await page.screenshot({ path: resolve(output, `${scenario.name}-lanes.png`) })
      await frame.getByRole('button', { name: zh ? '执行分工' : 'Responsibilities', exact: true }).click()
      const dialog = frame.getByRole('dialog')
      await expect(dialog).toContainText(zh ? '未配置' : 'Not configured')
      await dialog.getByRole('button', { name: zh ? '配置负责人' : 'Configure owner', exact: true }).click()
      await dialog.getByRole('combobox', { name: zh ? '来源' : 'Source', exact: true }).click()
      await frame.getByRole('option', { name: zh ? '指定账号' : 'Select account', exact: true }).click()
      await dialog.getByRole('combobox', { name: zh ? '选择负责人' : 'Choose owner', exact: true }).click()
      await frame.getByRole('option', { name: 'Reviewer C', exact: true }).click()
      await dialog
        .getByLabel(zh ? '调整原因' : 'Reason for change', { exact: true })
        .fill('Assign independent reviewer')
      assert.equal(await dialog.evaluate((el) => el.scrollWidth > el.clientWidth), false)
      await page.screenshot({ path: resolve(output, `${scenario.name}-editor.png`) })
      await dialog.getByRole('button', { name: zh ? '保存配置' : 'Save configuration', exact: true }).click()
      await expect(dialog.getByRole('status')).toContainText(zh ? '已保存' : 'saved')
      await expect(dialog).toContainText('Reviewer C')
      assert.equal(actions.length, 1)
      assert.equal(actions[0].roundId, graph.roundId)
      assert.equal(actions[0].expectedRevision, 'fixture-revision')
      assert.deepEqual(actions[0].userIds, [reviewer])
      assert.match(actions[0].requestId, /^[0-9a-f-]{36}$/)
      assert.equal('projectId' in actions[0], false)
      assert.deepEqual(errors, [])
    } catch (error) {
      await page.screenshot({ path: resolve(output, `${scenario.name}-failure.png`) })
      throw error
    } finally {
      await browser.close()
      await preview.close()
    }
  })
}
