import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import test, { before, after } from 'node:test'
import { chromium, expect } from '@playwright/test'
import { startRemoteViewPreview } from '../remote-view-preview/preview-host.mjs'
import config from '../../packages/server-ai/src/xpert-project/remote-components/project-tasks/preview.config.mjs'

const root = resolve(import.meta.dirname, '../..')
const viewRoot = resolve(root, 'packages/server-ai/src/xpert-project/remote-components/project-tasks')
const output = process.env.PROJECT_TASKS_E2E_OUTPUT ?? resolve(tmpdir(), 'project-task-board-motion')
execFileSync(process.execPath, [resolve(viewRoot, 'build.mjs'), '--check'], { cwd: root, stdio: 'pipe' })
let browser
before(async () => {
  browser = await chromium.launch({ headless: true })
  await mkdir(output, { recursive: true })
})
after(async () => browser?.close())

async function setup(t, { reducedMotion = 'no-preference', width = 1560, dark = false, many = false } = {}) {
  const state = structuredClone(config.state)
  const task = (id, status) => ({
    ...state.graph.tasks[0],
    id,
    title: id,
    kind: 'task',
    status,
    parentTaskId: null,
    predecessorIds: [],
    executionCount: id === '移动任务' ? 1 : 0,
    executionVersion: '1'
  })
  state.graph.progressive = true
  state.graph.tasks = [
    task('移动任务', 'todo'),
    task('后续任务', 'todo'),
    task('正在执行', 'in_progress'),
    task('完成任务', 'done'),
    ...(many ? Array.from({ length: 14 }, (_, index) => task(`排队任务 ${index}`, 'todo')) : [])
  ]
  state.graph.executions = [{ id: 'execution-1', taskId: '移动任务', attempt: 1, status: 'running' }]
  const executionReads = []
  const preview = await startRemoteViewPreview(
    {
      ...config,
      state,
      logStartup: false,
      hostContext: {
        ...config.hostContext,
        theme: {
          mode: dark ? 'dark' : 'light',
          density: 'compact',
          tokens: {
            densityRootFontSize: '14px',
            ...(dark
              ? { colorBackground: '#09090b', colorCard: '#18181b', colorForeground: '#fafafa', colorMuted: '#27272a' }
              : {})
          }
        }
      },
      handleRequest(message, context) {
        const parameters = message.query?.parameters
        if (message.type === 'requestData' && parameters?.resource === 'executions') {
          executionReads.push(parameters.taskIds)
          return {
            data: {
              items: context.state.graph.executions.filter((item) => parameters.taskIds.includes(item.taskId)),
              next: null,
              version: context.state.graph.cursor
            }
          }
        }
        return config.handleRequest(message, context)
      }
    },
    { port: 0 }
  )
  const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(() => {
    window.boardAnimations = []
    window.boardObservers = []
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args)
      if (this.matches('[data-board-motion-id], [data-board-reflow-id]')) {
        // Inspect real browser interpolation deterministically without slowing production motion.
        if (!window.boardMotionLive) animation.pause()
        const record = { element: this, animation, finished: false }
        animation.addEventListener('finish', () => {
          record.finished = true
        })
        window.boardAnimations.push(record)
      }
      return animation
    }
    const Observer = window.IntersectionObserver
    window.IntersectionObserver = class extends Observer {
      constructor(...args) {
        super(...args)
        this.targets = new Set()
        window.boardObservers.push(this)
      }
      observe(element) {
        this.targets.add(element)
        return super.observe(element)
      }
      unobserve(element) {
        this.targets.delete(element)
        return super.unobserve(element)
      }
      disconnect() {
        this.targets.clear()
        return super.disconnect()
      }
    }
  })
  t.after(async () => {
    await page.close()
    await preview.close()
    assert.deepEqual(errors, [])
  })
  await page.goto(preview.url)
  const frame = page.frameLocator('#remote-view')
  await frame.getByRole('tab', { name: '状态看板', exact: true }).click()
  const card = (id = '移动任务') => frame.locator(`article[data-task-id="${id}"]`)
  const ghost = (id = '移动任务') => frame.locator(`[data-board-motion-id="${id}"]`)
  await expect(card()).toBeVisible()
  await expect.poll(() => executionReads.some((ids) => ids.includes('移动任务'))).toBe(true)
  const change = (statuses) => {
    for (const [id, status] of Object.entries(statuses)) {
      const task = preview.state.graph.tasks.find((task) => task.id === id)
      task.status = status
      task.executionVersion = String(Number(task.executionVersion) + 1)
    }
    preview.state.graph.cursor = String(Number(preview.state.graph.cursor) + 1)
  }
  const refresh = async () => {
    const button = frame.getByRole('button', { name: '刷新', exact: true })
    await expect(button).toBeEnabled()
    // Keep keyboard focus on its existing control while delivering an ordinary refresh.
    await button.evaluate((element) => element.click())
  }
  const finish = () =>
    frame.locator('body').evaluate(() => {
      for (const { animation } of window.boardAnimations) {
        if (animation.playState !== 'idle') animation.finish()
      }
    })
  const clean = async () => {
    await expect(frame.locator('[data-board-motion-id], [data-board-reflow-id]')).toHaveCount(0)
    assert.equal(
      await frame
        .locator('article[data-task-id]')
        .evaluateAll((cards) => cards.every((el) => el.style.opacity !== '0')),
      true
    )
  }
  return { preview, page, frame, card, ghost, change, refresh, finish, clean, executionReads }
}

test('moves a card across lanes, expands an empty lane, reflows siblings and rebinds execution visibility', async (t) => {
  const { page, frame, card, ghost, change, refresh, finish, clean, executionReads } = await setup(t)
  const original = await card().elementHandle()
  const before = await card().boundingBox()
  const empty = await frame.locator('section[aria-label="待审核"]').boundingBox()
  await card().getByRole('button', { name: '移动任务', exact: true }).focus()
  change({ 移动任务: 'review' })
  await refresh()
  await expect(ghost()).toHaveCount(1)
  assert.equal(await original.evaluate((element) => element.isConnected), false)
  await expect(card().getByRole('button', { name: '移动任务', exact: true })).toBeFocused()
  assert.equal(await card().evaluate((element) => element.style.opacity), '0')
  assert.ok((await frame.locator('section[aria-label="待审核"]').boundingBox()).width > empty.width)
  const initial = await ghost().boundingBox()
  assert.ok(Math.abs(initial.x - before.x) < 1 && Math.abs(initial.y - before.y) < 1)
  const target = await card().boundingBox()
  await frame.locator('body').evaluate(() => {
    for (const { animation } of window.boardAnimations) if (animation.playState !== 'idle') animation.currentTime = 80
  })
  const middle = await ghost().boundingBox()
  assert.ok(middle.x > before.x + 1 && middle.x < target.x - 1, 'interpolates instead of jumping')
  assert.equal(await ghost().evaluate((el) => el.closest('section')), null, 'flight is outside lane clipping')
  assert.equal(await ghost().evaluate((el) => el.inert && el.getAttribute('aria-hidden') === 'true'), true)
  await expect
    .poll(() => card().evaluate((el) => window.boardObservers.some((observer) => observer.targets.has(el))))
    .toBe(true)
  assert.equal(
    await frame
      .locator('body')
      .evaluate(() => window.boardObservers.flatMap((o) => [...o.targets]).some((el) => !el.isConnected)),
    false
  )
  assert.ok(executionReads.length >= 2, 'moved task continues loading execution history')
  assert.equal(
    await frame
      .locator('body')
      .evaluate(() => window.boardAnimations.some(({ element }) => element.dataset.boardReflowId === '后续任务')),
    true
  )
  await page.screenshot({ path: resolve(output, 'cross-lane-midpoint.png') })
  await finish()
  await clean()
  await card().getByRole('button', { name: '移动任务', exact: true }).click()
  await expect(frame.getByRole('dialog')).toBeVisible()
})

test('retargets an interrupted flight from its current position and handles simultaneous status changes', async (t) => {
  const { page, frame, card, ghost, change, refresh, finish, clean } = await setup(t, { dark: true })
  change({ 移动任务: 'review' })
  await refresh()
  await expect(ghost()).toHaveCount(1)
  await frame.locator('body').evaluate(() => {
    for (const { animation } of window.boardAnimations) if (animation.playState !== 'idle') animation.currentTime = 90
  })
  const current = await ghost().boundingBox()
  const first = await ghost().elementHandle()
  change({ 移动任务: 'in_progress', 正在执行: 'done' })
  await refresh()
  await expect.poll(() => first.evaluate((el) => el.isConnected)).toBe(false)
  await expect(frame.locator('[data-board-motion-id]')).toHaveCount(2)
  const next = await ghost().boundingBox()
  assert.ok(Math.abs(next.x - current.x) < 1 && Math.abs(next.y - current.y) < 1)
  await page.screenshot({ path: resolve(output, 'concurrent-dark.png') })
  await finish()
  await clean()
  assert.equal(await card().evaluate((el) => el.closest('section').getAttribute('aria-label')), '进行中')
})

test('polling animates status changes; ordinary refreshes and filtering do not', async (t) => {
  const { frame, ghost, change, refresh, finish, clean } = await setup(t)
  assert.equal(await frame.locator('body').evaluate(() => window.boardAnimations.length), 0)
  await refresh()
  await clean()
  assert.equal(await frame.locator('body').evaluate(() => window.boardAnimations.length), 0)
  change({ 移动任务: 'review' })
  await expect(ghost()).toHaveCount(1, { timeout: 7000 })
  await finish()
  await clean()
  const count = await frame.locator('body').evaluate(() => window.boardAnimations.length)
  await frame.getByRole('textbox', { name: /搜索任务/ }).fill('后续')
  await expect(frame.locator('article[data-task-id]')).toHaveCount(1)
  assert.equal(await frame.locator('body').evaluate(() => window.boardAnimations.length), count)
})

test('cleans up on scrolling, pointer interaction, resizing, reduced motion and view unmount', async (t) => {
  const { page, frame, card, ghost, change, refresh, clean } = await setup(t, { many: true })
  for (const action of ['scroll', 'pointer', 'resize', 'reduced', 'unmount']) {
    change({ 移动任务: action === 'pointer' || action === 'reduced' ? 'todo' : 'review' })
    await refresh()
    await expect(ghost()).toHaveCount(1)
    if (action === 'scroll') {
      await frame.locator('section[aria-label="待开始"]').evaluate((el) => {
        el.scrollTop = 30
      })
      await clean()
      await frame.locator('section[aria-label="待开始"]').evaluate((el) => {
        el.scrollTop = 0
      })
    } else if (action === 'pointer') {
      await card().dispatchEvent('pointerdown', { button: 0, pointerType: 'mouse', isPrimary: true })
      await clean()
    } else if (action === 'resize') {
      await page.setViewportSize({ width: 1450, height: 900 })
      await clean()
    } else if (action === 'reduced') {
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await clean()
      await page.emulateMedia({ reducedMotion: 'no-preference' })
    } else {
      await frame.getByRole('tab', { name: '全部任务', exact: true }).click()
      await clean()
      await frame.getByRole('tab', { name: '状态看板', exact: true }).click()
      await clean()
    }
  }
})

test('respects reduced motion and skips offscreen flight without changing scroll position', async (t) => {
  for (const options of [{ reducedMotion: 'reduce' }, { width: 390 }]) {
    const { frame, card, change, refresh, finish, clean } = await setup(t, options)
    change({ 移动任务: 'review' })
    await refresh()
    await expect.poll(() => card().evaluate((el) => el.closest('section')?.getAttribute('aria-label'))).toBe('待审核')
    await finish()
    await clean()
    assert.equal(
      await frame
        .locator('body')
        .evaluate(() => window.boardAnimations.some(({ element }) => element.hasAttribute('data-board-motion-id'))),
      false
    )
    assert.equal(await frame.locator('[data-task-scroll="board"]').evaluate((el) => el.scrollLeft), 0)
  }
})

test('finishes native animations and restores the real cards without a test-driven finish', async (t) => {
  const { frame, change, refresh, clean } = await setup(t)
  await frame.locator('body').evaluate(() => {
    window.boardMotionLive = true
  })
  change({ 移动任务: 'review' })
  await refresh()
  await expect
    .poll(() =>
      frame
        .locator('body')
        .evaluate(() =>
          window.boardAnimations.some(
            ({ element, finished }) => element.dataset.boardMotionId === '移动任务' && finished
          )
        )
    )
    .toBe(true)
  await clean()
})

test('keeps live status updates immediate while the user is panning the board', async (t) => {
  const { page, frame, card, change, refresh, clean } = await setup(t)
  const board = frame.locator('[data-task-scroll="board"]')
  const bounds = await board.boundingBox()
  await page.mouse.move(bounds.x + 100, bounds.y + 500)
  await page.mouse.down()
  await page.mouse.move(bounds.x + 110, bounds.y + 510)
  await expect(board).toHaveAttribute('data-panning', 'true')
  change({ 移动任务: 'review' })
  await refresh()
  await expect.poll(() => card().evaluate((el) => el.closest('section')?.getAttribute('aria-label'))).toBe('待审核')
  assert.equal(await frame.locator('body').evaluate(() => window.boardAnimations.length), 0)
  await page.mouse.up()
  await clean()
})
