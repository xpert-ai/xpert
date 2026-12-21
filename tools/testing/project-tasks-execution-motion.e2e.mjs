import assert from 'node:assert/strict'
import test from 'node:test'
import { chromium, expect } from '@playwright/test'
import { startRemoteViewPreview } from '../remote-view-preview/preview-host.mjs'

process.env.TASKS_PREVIEW_SCENARIO = 'pipeline-managed'
const { default: config } =
  await import('../../packages/server-ai/src/xpert-project/remote-components/project-tasks/preview.config.mjs')

test('follows the live delegate with a theme-aware marker until sync is lost or execution ends', async () => {
  const state = structuredClone(config.state)
  const ago = (seconds) => new Date(Date.now() - seconds * 1000).toISOString()
  state.graph.tasks = ['parent', 'child'].map((id) => ({
    ...state.graph.tasks[0],
    id,
    title: id,
    kind: 'task',
    status: 'in_progress'
  }))
  state.graph.executions = [
    {
      id: 'dispatch',
      taskId: 'parent',
      attempt: 1,
      executorName: 'Coordinator',
      status: 'succeeded',
      startedAt: ago(90),
      completedAt: ago(62)
    },
    {
      id: 'work',
      taskId: 'child',
      attempt: 1,
      status: 'running',
      invocationId: 'tool',
      invocationStatus: 'running',
      runtimeProvider: 'fixture-tool',
      runtimeToolId: 'codex',
      timelineParent: { parentAttemptId: 'dispatch', registeredAt: ago(65) }
    }
  ]
  const theme = {
    density: 'compact',
    tokens: { densityRootFontSize: '16px', radiusSm: '2px', colorPrimary: '#b45309' }
  }
  const hostContext = { ...config.hostContext, theme, initialQuery: { parameters: { initialTab: 'execution' } } }
  const preview = await startRemoteViewPreview({ ...config, state, hostContext, logStartup: false }, { port: 0 })
  const browser = await chromium.launch({ headless: true })
  try {
    const page = await browser.newPage({ viewport: { width: 820, height: 760 }, reducedMotion: 'no-preference' })
    await page.goto(preview.url)
    const frame = page.frameLocator('#remote-view')
    const live = frame.locator('[data-execution-live]')
    const now = frame.locator('[data-execution-now]').first()
    const bar = frame.locator('[data-execution-bar="running"]')
    const head = frame.locator('[data-execution-head]')
    const label = frame.locator('[data-execution-now-label]')
    await expect(live).toHaveCount(1)
    await expect(live).toHaveCSS('background-color', 'rgb(180, 83, 9)')
    await expect(live).toHaveCSS('border-radius', '2px')
    await expect(live).toHaveCSS('height', '12px')
    await expect(label).toHaveCSS('white-space', 'nowrap')
    const stripes = live.locator('.execution-stripes')
    await expect(stripes).toBeVisible()
    await expect(stripes).toHaveCSS('animation-name', 'execution-flow')
    await expect(stripes).toHaveCSS('animation-duration', '1.2s')
    await expect(stripes).toHaveCSS('animation-timing-function', 'linear')
    await expect(stripes).toHaveCSS('background-size', '7px 7px')
    await expect(stripes).toHaveCSS('background-image', /repeating-linear-gradient\(135deg/)
    const start = await stripes.evaluate((el) => getComputedStyle(el).transform)
    await expect.poll(() => stripes.evaluate((el) => getComputedStyle(el).transform)).not.toEqual(start)
    const fill = await head.evaluate((el) => {
      const swatch = document.createElement('span')
      swatch.style.backgroundColor = 'var(--background)'
      el.append(swatch)
      const background = getComputedStyle(swatch).backgroundColor
      swatch.remove()
      return { background, center: getComputedStyle(el.lastElementChild).backgroundColor }
    })
    assert.equal(fill.center, fill.background)
    await expect(head.locator('.execution-pulse')).toHaveCSS('animation-name', 'execution-beat')
    const delta = await head.evaluate((el) => {
      const p = el.getBoundingClientRect()
      return p.x + p.width / 2 - document.querySelector('[data-execution-now]').getBoundingClientRect().x
    })
    assert.ok(Math.abs(delta) < 1.5)
    const running = frame.locator('[data-agent-record]').filter({ has: bar })
    const initial = await running.innerText()
    await expect.poll(() => running.innerText(), { timeout: 3500 }).not.toEqual(initial)
    // Constrain only the rendered width. The execution clock stays live.
    const constrain = (width) => live.evaluate((el, value) => (el.style.maxWidth = value), width)
    await constrain('1rem')
    await expect(stripes).toBeHidden()
    await expect(head).toBeVisible()
    await constrain('3rem')
    await expect(stripes).toBeVisible()
    await expect(stripes).toHaveCSS('background-size', '7px 7px')
    await expect(head.locator('.execution-pulse')).toHaveCSS('animation-name', 'execution-beat')
    await constrain('')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(stripes).toBeVisible()
    await expect(stripes).toHaveCSS('animation-name', 'none')
    await expect(head.locator('.execution-pulse')).toBeHidden()
    await expect(now).toBeVisible()
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await bar.evaluate(() => window.dispatchEvent(new Event('offline')))
    await expect(live).toHaveCount(0)
    await expect(now).toHaveCount(0)
    await expect(bar).toBeVisible()
    await bar.evaluate(() => window.dispatchEvent(new Event('online')))
    await expect(live).toHaveCount(1, { timeout: 11000 })
    const graph = preview.state.graph
    Object.assign(graph.executions[1], {
      status: 'succeeded',
      invocationStatus: 'succeeded',
      runtimeCompletedAt: ago(0)
    })
    graph.cursor += '-finished'
    await expect(frame.locator('[data-execution-bar="succeeded"]')).toHaveCount(2, { timeout: 11000 })
    await expect(head).toHaveCount(0)
    await expect(label).toHaveCount(0)
    await expect(live).toHaveCount(0)
  } finally {
    await browser.close()
    await preview.close()
  }
})
