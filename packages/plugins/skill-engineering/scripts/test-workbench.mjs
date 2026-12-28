import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { build } from 'esbuild'
import { expect } from '@playwright/test'
import { startRemoteViewPreview } from '../../../../tools/remote-view-preview/preview-host.mjs'
import { workbenchFixture } from './workbench.fixture.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..')
const require = createRequire(import.meta.url)
const contracts = require(resolve(root, 'packages/contracts/dist/index.cjs.js'))
const output = process.env.SKILL_WORKBENCH_TEST_OUTPUT ?? resolve(tmpdir(), 'skill-workbench-tests')
await mkdir(output, { recursive: true })
const browser = await chromium.launch({ headless: true })
// Use the existing theme mapper and host adapter so dark-mode tests carry real tokens.
const themeBundle = await build({
  stdin: {
    contents: `import { installShadcnThemeVars } from './packages/shadcn-ui/src/theme';
    import { createRemoteTheme } from './apps/cloud/src/app/@shared/view-extension/renderers/remote-component-theme';
    export function read(mode) { document.documentElement.classList.toggle('dark', mode === 'dark');
      installShadcnThemeVars(); return createRemoteTheme(document, mode); }`,
    resolveDir: root
  },
  bundle: true,
  write: false,
  format: 'iife',
  globalName: 'ThemeFixture'
})
async function hostTheme(mode) {
  const page = await browser.newPage()
  try {
    await page.addScriptTag({ content: themeBundle.outputFiles[0].text })
    return await page.evaluate((mode) => ThemeFixture.read(mode), mode)
  } finally {
    await page.close()
  }
}
let checks = 0
const previews = [],
  contexts = []
async function open({ locale = 'zh-Hans', mode = 'light', width = 1200, feedbackOnly = true } = {}) {
  const fixture = workbenchFixture(contracts)
  fixture.state.feedbackOnly = feedbackOnly
  const init = {
    manifest: { key: feedbackOnly ? 'SkillFeedback:my-skills' : 'SkillEngineering:workbench' },
    scopeRevision: 1,
    locale,
    theme: await hostTheme(mode),
    initialQuery: { parameters: { screen: feedbackOnly ? 'requests' : 'skill' }, selectionId: fixture.skillId }
  }
  const preview = await startRemoteViewPreview(
    {
      title: 'Skill Workbench contract test',
      workspaceRoot: root,
      instanceId: 'skill-workbench-test',
      isolatedOrigin: true,
      component: {
        root: resolve(root, 'packages/plugins/skill-engineering/src/views/workbench/remote-components/workbench'),
        runtime: 'react'
      },
      hostContext: init,
      state: fixture.state,
      handleRequest: fixture.handleRequest,
      logStartup: false,
      logErrors: false
    },
    { port: 0 }
  )
  previews.push(preview)
  const context = await browser.newContext({ viewport: { width, height: 800 } })
  contexts.push(context)
  const page = await context.newPage(),
    errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    for (const name of ['localStorage', 'sessionStorage'])
      Object.defineProperty(window, name, {
        configurable: true,
        get() {
          throw new DOMException('Blocked', 'SecurityError')
        }
      })
    Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: undefined })
  })
  await page.goto(preview.url)
  const frame = page.frameLocator('iframe')
  await expect(frame.locator('h1')).toBeVisible()
  return { ...fixture, page, frame, errors, init }
}
async function geometry(frame) {
  await expect(frame.getByRole('dialog')).toHaveCSS('opacity', '1')
  const result = await frame.locator('[role="dialog"]').evaluate((dialog) => {
    const bounds = dialog.getBoundingClientRect(),
      select = dialog.querySelector('[role="combobox"]')?.getBoundingClientRect()
    const footer = dialog.querySelector('[data-slot="dialog-footer"]')?.getBoundingClientRect()
    const style = getComputedStyle(document.documentElement)
    return {
      bounded: bounds.left >= 0 && bounds.right <= innerWidth && bounds.top >= 0 && bounds.bottom <= innerHeight,
      selectBounded: !select || (select.left >= bounds.left && select.right <= bounds.right),
      footerBounded: !footer || (footer.top >= bounds.top && footer.bottom <= bounds.bottom),
      borders: ['--border', '--input', '--ring'].map((key) => style.getPropertyValue(key).trim()),
      overflow: dialog.scrollWidth > dialog.clientWidth + 1
    }
  })
  assert.equal(result.bounded, true)
  assert.equal(result.selectBounded, true)
  assert.equal(result.footerBounded, true)
  assert.equal(result.overflow, false)
  assert.ok(result.borders.every(Boolean))
  checks++
}
try {
  const daily = await open({ width: 390, mode: 'dark' })
  const { page, frame, state, read } = daily
  await expect(frame.getByRole('button', { name: '受管技能', exact: true })).toHaveCount(0)
  await frame.getByRole('button', { name: '提交技能反馈', exact: true }).click()
  const dialog = frame.getByRole('dialog')
  await expect(dialog.getByRole('combobox')).toBeVisible()
  await dialog.getByRole('button', { name: '核对完整技能与执行信息' }).click()
  await expect(dialog.getByText(read.versionId, { exact: true })).toBeVisible()
  await geometry(frame)
  await expect(frame.locator('html')).toHaveClass(/dark/)
  const darkBackground = await frame
    .locator('html')
    .evaluate((element) => getComputedStyle(element).getPropertyValue('--xui-color-background'))
  assert.equal(darkBackground.trim(), daily.init.theme.tokens.colorBackground)
  await page.screenshot({ animations: 'disabled', path: resolve(output, 'feedback-dark-narrow.png') })
  await dialog.getByLabel('摘要', { exact: true }).fill('希望增加厘米输出。')
  await dialog.getByLabel('期望结果', { exact: true }).fill('123.45 cm')
  await dialog.getByLabel('实际表现', { exact: true }).fill('Meters only')
  state.failNext = true
  await dialog.getByRole('button', { name: '提交技能反馈', exact: true }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByLabel('摘要', { exact: true })).toHaveValue('希望增加厘米输出。')
  await dialog.getByRole('button', { name: '提交技能反馈', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  assert.deepEqual(state.actions[0].input, state.actions[1].input)
  assert.equal(state.actions[1].input.executionId, read.executionId)
  assert.equal(state.actions[1].input.versionId, read.versionId)
  assert.match(state.actions[1].input.requestKey, /^[0-9a-f-]{36}$/)
  checks++
  // Publication, adoption and a fresh execution are separate host facts.
  state.requests[0].availableVersionId = 'SKILL-EVO-new-version'
  await frame.getByRole('button', { name: '刷新', exact: true }).click()
  await frame.getByRole('button', { name: '在本项目采用', exact: true }).click()
  await expect(frame.getByRole('alertdialog')).toBeVisible()
  await frame.getByRole('alertdialog').getByRole('button', { name: '在本项目采用' }).click()
  await frame.getByRole('button', { name: '执行后确认效果' }).click()
  await expect(dialog.getByRole('combobox')).toBeVisible()
  await dialog.getByLabel('描述实际验证结果').fill('Centimeters are correct after rerun')
  await dialog.getByRole('button', { name: '确认已解决', exact: true }).click()
  await expect(frame.getByText('你已确认解决', { exact: true })).toBeVisible()
  const adoption = state.actions.find(({ actionKey }) => actionKey === 'choice').input
  assert.equal(adoption.expectedRevision, 2)
  assert.equal(adoption.adoption.expectedRevision, 1)
  assert.equal(adoption.adoption.projectId, daily.projectId)
  const verification = state.actions.find(({ actionKey }) => actionKey === 'verify').input
  assert.equal(verification.versionId, 'SKILL-EVO-new-version')
  assert.equal(verification.executionId, daily.executionId)
  assert.equal(verification.expectedRevision, 3)
  checks++

  const english = await open({ locale: 'en_US', width: 980 })
  await english.frame.getByRole('button', { name: 'Share skill feedback', exact: true }).click()
  await expect(english.frame.getByRole('dialog').getByRole('combobox')).toBeVisible()
  await geometry(english.frame)
  await english.page.screenshot({ animations: 'disabled', path: resolve(output, 'feedback-english-light.png') })
  await expect(english.frame.locator('html')).toHaveAttribute('lang', 'en-US')
  const fallback = await open({ locale: 'zh-TW', width: 390 })
  await expect(fallback.frame.getByRole('button', { name: 'Share skill feedback', exact: true })).toBeVisible()
  checks++

  const engineer = await open({ feedbackOnly: false })
  await expect(engineer.frame.getByText('修订 9', { exact: true })).toBeVisible()
  await expect(engineer.frame.getByRole('link', { name: 'Git 变更请求' })).toHaveAttribute(
    'href',
    engineer.skill.changeRequest.url
  )
  await engineer.frame.getByRole('button', { name: '项目交付流水线', exact: true }).click()
  await expect.poll(() => engineer.state.commands.length).toBe(1)
  assert.deepEqual(engineer.state.commands[0].payload, { target: 'project.pipelines', projectId: engineer.projectId })
  await engineer.frame.getByRole('button', { name: '分诊', exact: true }).click()
  const triage = engineer.frame.getByRole('dialog')
  await triage.getByLabel('分诊', { exact: true }).click()
  await engineer.frame.getByRole('option', { name: '技能内容缺陷', exact: true }).click()
  await triage.getByLabel('理由与证据').fill('Reproduced with synthetic input')
  await expect(triage.getByRole('button', { name: '保存分诊' })).toBeDisabled()
  await triage.getByLabel('交付流水线', { exact: true }).click()
  await engineer.frame.getByRole('option', { name: 'Independent delivery' }).click()
  await triage.getByRole('button', { name: '保存分诊' }).click()
  await expect(triage).toHaveCount(0)
  assert.deepEqual(engineer.state.actions[0].parameters, { pageKey: 'workbench' })
  assert.equal(engineer.state.actions[0].input.deliveryBindingId, engineer.skill.deliveryBindings[1].id)
  checks++
  await engineer.frame.getByRole('button', { name: '独立评测', exact: true }).click()
  const evaluation = engineer.frame.getByRole('dialog')
  await evaluation.getByLabel('运行入口文件').fill('scripts/convert.py')
  await evaluation.getByLabel('评测用例', { exact: false }).fill('not json')
  await evaluation.getByRole('button', { name: '冻结这份评测' }).click()
  await expect(evaluation.getByRole('alert')).toBeVisible()
  assert.equal(engineer.state.actions.length, 1)
  await evaluation
    .getByLabel('评测用例', { exact: false })
    .fill(JSON.stringify([{ key: 'length', input: '{"millimeters":"1000"}', expected: '{"meters":"1.000000"}' }]))
  await geometry(engineer.frame)
  await engineer.page.screenshot({ animations: 'disabled', path: resolve(output, 'evaluation-light.png') })
  await evaluation.getByRole('button', { name: '冻结这份评测' }).click()
  await expect(evaluation).toHaveCount(0)
  assert.deepEqual(engineer.state.actions[1].parameters, { pageKey: 'workbench' })
  assert.equal(engineer.state.actions[1].input.expectedRevision, 9)
  checks++
  await engineer.frame.getByRole('button', { name: '返回技能目录', exact: true }).click()
  await expect.poll(() => engineer.state.commands.length).toBe(2)
  assert.equal(engineer.state.commands[1].payload.viewKey, engineer.init.manifest.key)
  // Acknowledgement alone must not discard state before the host commits its new query.
  await expect(engineer.frame.getByRole('button', { name: '返回技能目录', exact: true })).toBeVisible()
  await engineer.page.evaluate((init) => {
    document.querySelector('iframe').contentWindow.postMessage(
      {
        channel: 'xpertai.remote_component',
        protocolVersion: 1,
        instanceId: 'skill-workbench-test',
        type: 'init',
        ...init,
        scopeRevision: 2,
        initialQuery: { page: 3, parameters: { screen: 'overview', search: 'units' } }
      },
      '*'
    )
  }, engineer.init)
  await expect(engineer.frame.getByLabel('搜索受管技能', { exact: true })).toHaveValue('units')
  await expect
    .poll(() => engineer.state.reads.some((query) => query.page === 3 && query.parameters?.search === 'units'))
    .toBe(true)
  checks++
  for (const scenario of [daily, english, fallback, engineer]) assert.deepEqual(scenario.errors, [])
  console.log(
    `Passed ${checks} Workbench scenario checks against production assets in opaque-origin iframes. Screenshots: ${output}`
  )
} finally {
  await browser.close()
  await Promise.all(previews.map((preview) => preview.close()))
}
