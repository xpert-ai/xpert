import { chromium, expect } from '@playwright/test'
import { startRemoteViewPreview } from '../remote-view-preview/preview-host.mjs'
import config from '../../packages/server-ai/src/chat-conversation/conversation-map/remote-components/conversation-map/trace.preview.config.mjs'
import { mkdir } from 'node:fs/promises'
import test from 'node:test'
import assert from 'node:assert/strict'

async function checkStackedCollaboration(view) {
  const box = (id) => view.locator('[data-trace-node="' + id + '"]').boundingBox()
  await expect(async () => {
    const [root, inventory, demand, stock, first, retry, canvas, panel] = await Promise.all([
      ...['assistant', 'inventory', 'demand', 'run:stock', 'run:first', 'run:retry'].map(box),
      view.getByTestId('execution-canvas').boundingBox(),
      view.getByTestId('trace-activity').boundingBox()
    ])
    assert.ok(root && inventory && demand && stock && first && retry && canvas && panel)
    assert.ok(canvas.y + canvas.height <= panel.y + 1, 'activity should be below the graph')
    assert.ok(root.y + root.height < inventory.y && root.y > canvas.y)
    assert.ok(Math.abs(inventory.y - demand.y) < 1 && inventory.x + inventory.width < demand.x)
    assert.ok(inventory.y + inventory.height < stock.y && demand.y + demand.height < first.y)
    assert.ok(Math.abs(first.y - retry.y) < 1 && first.x + first.width < retry.x)
    assert.ok(first.y + first.height <= canvas.y + canvas.height && retry.x + retry.width <= canvas.x + canvas.width)
    assert.ok(stock.x >= canvas.x && stock.x + stock.width < first.x)
  }).toPass({ timeout: 3500 })
}

test('one scoped execution across map, growth, collaboration, docked replay and activity', async () => {
  const preview = await startRemoteViewPreview(
    { ...config, state: structuredClone(config.state), logStartup: false },
    { port: 0 }
  )
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1448, height: 1086 } })
  page.setDefaultTimeout(4000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text())
  })
  const out = process.env.TRACE_SCREENSHOTS
  const shot = async (name) => {
    if (out) {
      await mkdir(out, { recursive: true })
      await page.screenshot({ path: out + '/' + name + '.png', animations: 'disabled' })
    }
  }
  const view = page.frameLocator('#remote-view')
  const button = (name) => view.getByRole('button', { name, exact: true })
  const row = (id) => view.locator('[data-trace-row="' + id + '"] button[aria-pressed]')
  const node = (id) => view.locator('[data-trace-node="' + id + '"]')
  try {
    await page.goto(preview.url)
    await expect(node('run:join')).toBeVisible({ timeout: 8000 })
    await row('run:join').click()
    await button('状态差异').click()
    await expect(view.getByTestId('trace-details')).toContainText('reorder_qty')
    await expect(view.getByTestId('trace-details')).toContainText('+ 34')
    await button('上一事件').click()
    await button('上一事件').click()
    await button('上一事件').click()
    await expect(view.getByTestId('trace-replay')).toContainText('14.0 s')
    await shot('01-执行树与活动记录')
    const rate = view.getByRole('combobox', { name: '倍速' })
    const rates = view.getByRole('listbox')
    await expect(rate).toHaveAttribute('data-slot', 'select-trigger')
    await expect(rate).toHaveText('1×')
    await rate.click()
    await expect(rates.getByRole('option')).toHaveText(['0.5×', '1×', '2×', '4×', '8×'])
    await rates.getByRole('option', { name: '2×', exact: true }).click()
    await expect(rate).toHaveText('2×')
    await expect(view.getByTestId('trace-replay')).toContainText('14.0 s')
    await button('移至底部').click()
    await expect(row('run:join')).toHaveAttribute('aria-pressed', 'true')
    await expect(async () => {
      const [join, first] = await Promise.all([node('run:join').boundingBox(), node('run:first').boundingBox()])
      assert.ok(join && first && join.y + join.height < first.y, 'the main branch must not overlap the first attempt')
    }).toPass({ timeout: 3500 })
    await shot('02-底部调试')
    await button('协作图').click()
    await expect(row('run:join')).toHaveAttribute('aria-pressed', 'true')
    await checkStackedCollaboration(view)
    await node('run:first').click({ timeout: 4500 })
    await button('事件').click()
    await expect(view.getByTestId('trace-details')).toContainText('TimeoutError')
    await shot('03-协作与异常')
    await row('demand').click()
    const details = view.getByTestId('trace-details')
    await expect(details).toContainText('预测 API · 首次')
    await expect(details).toContainText('预测 API · 重试')
    await expect(details).not.toContainText('库存查询')
    await details.getByRole('button', { name: /3.0 s 工具 · 开始/ }).click()
    await expect(details).not.toContainText('预测 API · 重试')
    await expect(details).not.toContainText('TimeoutError')
    await button('移至右侧').click()
    await expect(view.getByRole('separator', { name: '调整活动记录大小' })).toHaveAttribute(
      'aria-orientation',
      'vertical'
    )
    await button('退出回放').click()
    await view.getByPlaceholder('搜索调用').fill('重试')
    await expect(row('run:first')).toHaveCount(0)
    await row('run:retry').click()
    await button('输入输出').click()
    await expect(view.getByTestId('trace-details')).toContainText('6000')
    await view.getByPlaceholder('搜索调用').fill('')
    await button('播放').click()
    await expect(button('暂停')).toBeVisible()
    await button('暂停').click()
    await button('退出回放').click()
    await page.setViewportSize({ width: 390, height: 844 })
    const handle = view.getByRole('separator', { name: '调整活动记录大小' })
    await expect(handle).toHaveAttribute('aria-orientation', 'horizontal')
    await expect(row('run:retry')).toHaveAttribute('aria-pressed', 'true')
    await button('上一事件').click()
    for (const [width, height] of [
      [390, 844],
      [335, 650],
      [800, 510]
    ]) {
      await page.setViewportSize({ width, height })
      if (width === 800) {
        await expect(handle).toHaveAttribute('aria-orientation', 'vertical')
        await button('移至底部').click()
        for (let i = 0; i < 9; i++) await handle.press('ArrowUp')
      }
      await expect(async () => {
        const [stage, panel, replay, slider, exit] = await Promise.all([
          view.getByTestId('execution-stage').boundingBox(),
          view.getByTestId('trace-activity').boundingBox(),
          view.getByTestId('trace-replay').boundingBox(),
          view.getByRole('slider').boundingBox(),
          button('退出回放').boundingBox()
        ])
        assert.ok(stage && panel && replay && slider && exit)
        assert.ok(replay.y > stage.y + 60 && replay.y + replay.height <= panel.y + 1)
        assert.ok(panel.y + panel.height <= stage.y + stage.height + 1)
        assert.ok(slider.width > 60 && slider.x + slider.width <= stage.x + stage.width + 1)
        assert.ok(exit.x + exit.width <= replay.x + replay.width + 1)
      }).toPass({ timeout: 3500 })
      await button('本轮分析').click()
      await expect(view.getByTestId('trace-details').locator('dl')).toBeVisible()
      await button('本轮分析').click()
      if (width === 335) {
        await button('收起调用树').click()
        await expect(button('展开调用树')).toBeInViewport()
        await expect(button('输入输出')).toBeInViewport()
        await button('展开调用树').click()
        await expect(row('run:retry')).toHaveAttribute('aria-pressed', 'true')
        await expect(rate).toHaveText('2×')
        await rate.press('Enter')
        await expect(rates).toBeInViewport({ ratio: 1 })
        await shot('04-窄屏倍速')
        await page.keyboard.press('Home')
        await expect(rates.getByRole('option', { name: '0.5×' })).toBeFocused()
        await page.keyboard.press('Enter')
        await expect(rate).toHaveText('0.5×')
        await expect(button('退出回放')).toBeVisible()
      }
      await shot('04-窄屏-' + width)
    }
    await button('退出回放').click()
    await button('关闭活动面板').click()
    await expect(view.getByTestId('trace-activity')).toHaveCount(0)
    await page.setViewportSize({ width: 1240, height: 910 })
    await button('返回讨论脉络').click()
    await expect(view.getByTestId('trail-tree')).toBeVisible()
    await view.getByRole('tab', { name: '脉络图' }).click()
    await button('运行中 · 查看协作').click()
    await expect(button('协作图')).toHaveAttribute('aria-pressed', 'true')
    await expect(button('停止跟随')).toBeVisible()
    await checkStackedCollaboration(view)
    await shot('05-跟随执行')
    assert.deepEqual(errors, [])
  } catch (e) {
    await shot('error')
    console.error(errors.slice(0, 4), (await view.locator('body').innerText()).slice(0, 650))
    throw e
  } finally {
    await browser.close()
    await preview.close()
  }
})

test('recording controls explain scope on hover and focus and reflect expiry in the discussion overview', async () => {
  const state = { ...structuredClone(config.state), armed: false }
  const changes = []
  const preview = await startRemoteViewPreview(
    {
      ...config,
      state,
      logStartup: false,
      async handleRequest(message, context) {
        if (message.input?.type === 'traceCapture') changes.push(message.input.enabled)
        return config.handleRequest(message, context)
      }
    },
    { port: 0 }
  )
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1220, height: 800 } })
  const view = page.frameLocator('#remote-view')
  const button = (name) => view.getByRole('button', { name, exact: true })
  const start = button('开始记录')
  const stop = button('停止记录')
  const hint = view.getByRole('tooltip')
  const shot = async (name) => {
    if (!process.env.TRACE_SCREENSHOTS) return
    const { x, width, y } = await view.getByTestId('trail-toolbar').boundingBox()
    await page.screenshot({
      path: process.env.TRACE_SCREENSHOTS + '/' + name + '.png',
      clip: { x, y, width, height: 182 },
      animations: 'disabled'
    })
  }
  try {
    await page.clock.install()
    await page.goto(preview.url)
    await expect(start).toBeEnabled()
    await expect(start).toHaveText('')
    await start.hover()
    await expect(hint).toContainText('当前分支')
    await expect(hint).toContainText('10 分钟后自动停止')
    await expect(hint).toContainText('24 小时')
    await shot('08-开始记录')
    await start.click()
    await expect(stop).toBeEnabled()
    await expect(stop).toHaveText('')
    await page.mouse.move(0, 0)
    await stop.focus()
    await expect(hint).toContainText('停止记录不会中断当前执行')
    await shot('09-停止记录')
    await stop.press('Enter')
    await expect(start).toBeEnabled()
    await button('返回讨论脉络').click()
    await expect(view.getByTestId('trail-tree')).toBeVisible()
    await start.click()
    await expect(stop).toBeEnabled()
    state.armed = false
    await page.clock.fastForward(16000)
    await expect(start).toBeEnabled()
    assert.deepEqual(changes, [true, false, true])
  } finally {
    await browser.close()
    await preview.close()
  }
})

test('streams increments while keeping inspected errors pinned, then purges private details after revocation', async () => {
  const state = { ...structuredClone(config.state), demoTime: 7.5, revoked: false }
  const cursors = []
  const preview = await startRemoteViewPreview(
    {
      ...config,
      state,
      logStartup: false,
      async handleRequest(message, context) {
        const p = message.query?.parameters
        if (p?.operation === 'traceChanges') cursors.push(p.cursor)
        if (state.revoked && p?.operation?.startsWith('trace'))
          return { data: { item: { access: false, armed: false, events: [], cursor: 0, more: false, gap: false } } }
        return config.handleRequest(message, context)
      }
    },
    { port: 0 }
  )
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1448, height: 940 } })
  const view = page.frameLocator('#remote-view')
  const button = (name) => view.getByRole('button', { name, exact: true })
  const call = (id) => view.locator('[data-trace-row="run:' + id + '"] button[aria-pressed]')
  try {
    await page.goto(preview.url)
    await expect(call('first')).toBeVisible()
    await button('开始记录').click()
    await expect(button('停止记录')).toBeVisible()
    await button('协作图').click()
    await call('first').click()
    await button('事件').click()
    await expect(view.getByTestId('trace-details')).toContainText('TimeoutError')
    await expect(call('retry')).toHaveCount(0)
    state.demoTime = 9
    await expect(call('retry')).toContainText('运行中')
    await expect(view.locator('animateMotion').first()).toBeAttached()
    await expect(call('first')).toHaveAttribute('aria-pressed', 'true')
    await checkStackedCollaboration(view)
    if (process.env.TRACE_SCREENSHOTS)
      await page.screenshot({ path: process.env.TRACE_SCREENSHOTS + '/06-实时协作.png' })
    await page.setViewportSize({ width: 390, height: 844 })
    await checkStackedCollaboration(view)
    await expect(call('first')).toBeInViewport({ ratio: 0.95 })
    if (process.env.TRACE_SCREENSHOTS)
      await page.screenshot({ path: process.env.TRACE_SCREENSHOTS + '/07-窄屏实时协作.png' })
    await page.setViewportSize({ width: 1448, height: 940 })
    await checkStackedCollaboration(view)
    await button('上一事件').click()
    state.demoTime = 14
    await expect(view.getByTestId('execution-canvas')).toContainText('新增事件')
    await expect(call('first')).toHaveAttribute('aria-pressed', 'true')
    await button('回到实时').click()
    await expect(call('retry')).toContainText('3.0 s')
    assert.ok(cursors.some((n) => n > 0))
    state.revoked = true
    await expect(call('first')).toHaveCount(0)
    await expect(button('停止记录')).toHaveCount(0)
    await expect(view.getByTestId('trace-replay')).toHaveCount(0)
    await expect(view.getByTestId('trace-details')).not.toContainText('TimeoutError')
  } finally {
    await browser.close()
    await preview.close()
  }
})

test('collaboration keeps the same dash animation and flow dot across replay ticks and speed changes', async () => {
  const preview = await startRemoteViewPreview(
    { ...config, state: structuredClone(config.state), logStartup: false },
    { port: 0 }
  )
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ reducedMotion: 'no-preference' })
    const view = page.frameLocator('#remote-view')
    const button = (name) => view.getByRole('button', { name, exact: true })
    const slider = view.getByRole('slider', { name: '回放' })
    const edge = view.locator('[id="edge:demand"]')
    await page.goto(preview.url)
    await button('协作图').click()
    await slider.fill('2100')
    await expect(edge).toHaveCSS('animation-name', 'trace-flow')
    const motion = await edge.evaluateHandle((path) => ({
      path,
      dash: path.getAnimations()[0],
      dot: path.parentElement.querySelector('animateMotion')
    }))
    await button('播放').click()
    await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(3000)
    await view.getByRole('combobox', { name: '倍速' }).click()
    await view.getByRole('option', { name: '2×', exact: true }).click()
    await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(5000)
    await button('暂停').click()
    const continuity = await motion.evaluate(({ path, dash, dot }) => ({
      connected: path.isConnected,
      sameAnimation: dash != null && path.getAnimations()[0] === dash,
      completedCycle: (dash?.effect?.getComputedTiming().currentIteration ?? 0) >= 1,
      sameDot: !!dot?.isConnected
    }))
    assert.deepEqual(continuity, { connected: true, sameAnimation: true, completedCycle: true, sameDot: true })
    await slider.fill('14000')
    await expect(edge).toHaveCSS('animation-name', 'none')
    await expect(view.locator('[data-id="edge:demand"] animateMotion')).toHaveCount(0)
  } finally {
    await browser.close()
    await preview.close()
  }
})

test('snapshot links follow the host theme and flow while running even without a recorded spawn step', async () => {
  const primary = 'rgb(155, 69, 188)'
  const { theme } = config.hostContext
  const preview = await startRemoteViewPreview(
    {
      ...config,
      logStartup: false,
      hostContext: { ...config.hostContext, theme: { ...theme, tokens: { ...theme.tokens, colorPrimary: primary } } },
      state: { ...structuredClone(config.state), demoTime: 9 },
      async handleRequest(message, context) {
        const params = message.query?.parameters
        if (params?.operation?.startsWith('trace'))
          return { data: { item: { access: false, armed: false, events: [], cursor: 0, more: false, gap: false } } }
        const reply = await config.handleRequest(message, context)
        if (params?.operation === 'trail' && params.messageId) {
          const graph = reply.data.item
          graph.lanes = graph.lanes.map((lane) => ({ ...lane, spawnStepId: undefined }))
        }
        return reply
      }
    },
    { port: 0 }
  )
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ reducedMotion: 'no-preference' })
    const view = page.frameLocator('#remote-view')
    await page.goto(preview.url)
    await view.getByRole('button', { name: '协作图', exact: true }).click()
    await expect(view.getByText('快照更新', { exact: true })).toBeVisible()
    await expect(view.locator('[data-trace-node="assistant"]')).toHaveCSS('border-top-color', primary)
    await expect(view.locator('[data-trace-row="assistant"]')).toHaveCSS('color', primary)
    const running = view.locator('[id="edge:demand"]')
    await expect(running).toHaveCSS('stroke', primary)
    await expect(view.locator('[id="edge:inventory"]')).toHaveCSS('animation-name', 'none')
    const offset = () => running.evaluate((path) => getComputedStyle(path).strokeDashoffset)
    const initial = await offset()
    await expect.poll(offset).not.toBe(initial)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await expect(running).toHaveCSS('animation-name', 'none')
  } finally {
    await browser.close()
    await preview.close()
  }
})

test('plain execution remains interactive with reduced motion and no recording service', async () => {
  const navigation = []
  const saved = []
  const preview = await startRemoteViewPreview(
    {
      ...config,
      logStartup: false,
      handleEvent(message) {
        if (message.type === 'saveViewState') saved.push(message.state)
      },
      hostContext: { ...config.hostContext, locale: 'en-US' },
      state: { ...structuredClone(config.state), demoTime: 9 },
      async handleRequest(message, context) {
        if (message.commandKey === 'workbench.navigation.open') navigation.push(message.payload.parameters)
        if (message.query?.parameters?.operation?.startsWith('trace'))
          return {
            data: {
              item: { access: false, armed: false, unavailable: true, events: [], cursor: 0, more: false, gap: false }
            }
          }
        return config.handleRequest(message, context)
      }
    },
    { port: 0 }
  )
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1220, height: 780 }, reducedMotion: 'reduce' })
  const view = page.frameLocator('#remote-view')
  const button = (name) => view.getByRole('button', { name, exact: true })
  try {
    await page.goto(preview.url)
    await expect(view.getByText('Recording unavailable', { exact: true })).toBeVisible()
    await button('Collaboration').click()
    await expect(view.getByTestId('trace-replay')).toHaveCount(0)
    await expect(view.locator('animateMotion')).toHaveCount(0)
    await expect(button('Start recording')).toHaveCount(0)
    await expect(view.locator('[data-trace-row]')).toHaveCount(3)
    await view.locator('[data-trace-node="inventory"]').click()
    await expect(view.getByTestId('trace-details')).toContainText('库存核对')
    await expect(button('State')).toBeVisible()
    await expect(button('Messages')).toBeVisible()
    await button('Messages').click()
    await button('Collapse call tree').click()
    await expect(button('Expand call tree')).toHaveAttribute('aria-expanded', 'false')
    await expect.poll(() => saved.at(-1)?.trailPresentation).toBe('collaboration')
    await button('Dock right').click()
    await expect(button('Dock below')).toBeVisible()
    await expect(button('Expand call tree')).toBeVisible()
    await expect(button('Messages')).toHaveAttribute('aria-pressed', 'true')
    await expect.poll(() => saved.at(-1)?.trailPanel).toBe('right')
    assert.deepEqual(navigation, [], 'changing layout must not reopen the workbench iframe')
    await page.keyboard.press('Escape')
    await expect(view.getByTestId('trace-activity')).toHaveCount(0)
  } finally {
    await browser.close()
    await preview.close()
  }
})

test('discussion leaves and activity rows open the chosen turn and replay it only on request', async () => {
  const state = structuredClone(config.state)
  const snapshots = []
  const navigation = []
  let viewOpens = 0
  const other = '44444444-4444-4444-8444-444444444444'
  const [old, current, failed] = state.discussion.steps
  old.messageId = other
  current.executionId = 'assistant'
  failed.status = 'error'
  const preview = await startRemoteViewPreview(
    {
      ...config,
      state,
      logStartup: false,
      async handleRequest(message, context) {
        const p = message.query?.parameters ?? {}
        if (message.type === 'invokeClientCommand' && message.payload?.target === 'workbench.view') viewOpens++
        if (p.operation === 'trail' && p.messageId) navigation.push(p)
        if (p.operation === 'traceSnapshot') {
          snapshots.push(p)
          if (p.messageId === other)
            return { data: { item: { access: true, armed: false, events: [], cursor: 0, gap: false, more: false } } }
        }
        const result = await config.handleRequest(message, context)
        if (p.operation === 'trail' && p.messageId) result.data.item.threadId = p.threadId
        return result
      }
    },
    { port: 0 }
  )
  const browser = await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1200, height: 785 } })
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  const view = page.frameLocator('#remote-view')
  const btn = (name, root = view) => root.getByRole('button', { name, exact: true })
  const leaf = (id) => view.locator('[data-step-id="' + id + '"]')
  const row = (id) => view.locator('[data-turn="' + id + '"]')
  const card = view.getByTestId('turn-preview')
  const back = async () => {
    await btn('返回讨论脉络').click()
    await expect(leaf(current.id)).toBeVisible()
  }
  const shot = async (name) => {
    if (process.env.TRACE_SCREENSHOTS) {
      await mkdir(process.env.TRACE_SCREENSHOTS, { recursive: true })
      await page.screenshot({ path: process.env.TRACE_SCREENSHOTS + '/' + name + '.png', animations: 'disabled' })
    }
  }
  try {
    await page.goto(preview.url)
    await back()
    const count = snapshots.length
    await leaf(current.id).hover()
    await expect(btn('回放', card)).toBeEnabled()
    await expect(card).toContainText('18.0 s')
    await expect(card).toContainText('已记录')
    assert.equal(snapshots.length, count + 1)
    await shot('10-叶片快捷操作')
    await btn('执行树', card).click()
    await expect(btn('执行树')).toHaveAttribute('aria-pressed', 'true')
    await expect(btn('播放')).toBeVisible()
    await back()
    await leaf(current.id).focus()
    await expect(btn('回放', card)).toBeEnabled()
    await leaf(current.id).press('Tab')
    await expect(btn('执行树', card)).toBeFocused()
    await btn('执行树', card).press('Escape')
    await expect(card).toHaveCount(0)
    await expect(leaf(current.id)).toBeFocused()
    await leaf(current.id).hover()
    await btn('协作图', card).click()
    await expect(btn('协作图')).toHaveAttribute('aria-pressed', 'true')
    await back()
    await leaf(current.id).hover()
    await btn('回放', card).click()
    await expect(btn('暂停')).toBeVisible()
    await btn('暂停').click()
    await expect(btn('退出回放')).toBeVisible()
    const progress = view.getByRole('slider', { name: '回放' })
    const position = await progress.inputValue()
    assert.equal(viewOpens, 0, 'opening a local turn must keep the host mounted')
    await btn('移至右侧').click()
    await btn('移至底部').click()
    await view.locator('[data-trace-node="demand"]').click()
    const selectedDemand = view.locator('[data-trace-row="demand"] button[aria-pressed]')
    for (const mode of ['执行树', '协作图']) {
      await btn(mode).click()
      await expect(btn(mode)).toHaveAttribute('aria-pressed', 'true')
      await expect(progress).toHaveValue(position)
      await expect(selectedDemand).toHaveAttribute('aria-pressed', 'true')
    }
    const priorReads = snapshots.length
    await btn('刷新').click()
    await expect.poll(() => snapshots.length).toBeGreaterThan(priorReads)
    await expect(progress).toHaveValue(position)
    assert.equal(viewOpens, 0, 'replay layout changes must not re-open the host view')
    await expect(btn('退出回放')).toBeVisible()
    await btn('退出回放').click()
    await back()
    await btn('活动记录').click()
    await expect(row(old.id)).toContainText('仅快照')
    await expect(btn('回放', row(old.id))).toBeDisabled()
    await expect(btn('回放', row(current.id))).toBeEnabled()
    const inspector = view.getByTestId('trail-inspector')
    await expect(async () => {
      const [right, side] = await Promise.all([leaf(failed.id).boundingBox(), inspector.boundingBox()])
      assert.ok(right.x + right.width < side.x)
    }).toPass({ timeout: 2500 })
    await shot('11-状态与操作')
    await btn('回放', row(current.id)).click()
    await expect(btn('暂停')).toBeVisible()
    await back()
    await leaf(failed.id).hover()
    await btn('查看异常节点', card).click()
    await expect(view.locator('[data-trace-row="run:first"] button[aria-pressed]')).toHaveAttribute(
      'aria-pressed',
      'true'
    )
    assert.equal(navigation.at(-1).threadId, failed.threadId)
    await page.setViewportSize({ width: 335, height: 720 })
    await back()
    await btn('图例').click()
    await expect(btn('图例')).toHaveAttribute('aria-expanded', 'false')
    await leaf(current.id).hover()
    await expect(btn('回放', card)).toBeEnabled()
    const box = await card.boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= 335 && box.y >= 0 && box.y + box.height <= 720)
    await shot('12-窄屏悬停')
    await leaf(current.id).click()
    await expect(card).toHaveCount(0)
    await expect(btn('协作图', row(current.id))).toBeEnabled()
    await expect(btn('回放', row(current.id))).toBeEnabled()
    await shot('13-窄屏活动')
    await btn('协作图', row(current.id)).click()
    await expect(btn('协作图')).toHaveAttribute('aria-pressed', 'true')
    await expect(btn('播放')).toBeVisible()
    await expect(btn('退出回放')).toHaveCount(0)
    assert.equal(navigation.at(-1).messageId, current.messageId)
    assert.equal(navigation.at(-1).threadId, current.threadId)
    assert.deepEqual(errors, [])
  } catch (error) {
    await shot('leaf-error')
    throw error
  } finally {
    await browser.close()
    await preview.close()
  }
})

test('checkpoint inspection follows the clock, pauses when stepping and isolates the selected Agent', async () => {
  const start = Date.parse('2026-12-15T04:00:00Z')
  const preview = await startRemoteViewPreview(
    {
      ...config,
      state: structuredClone(config.state),
      logStartup: false,
      async handleRequest(message, context) {
        const p = message.query?.parameters
        if (p?.operation !== 'traceCheckpoints') return config.handleRequest(message, context)
        const { executionId, checkpointId } = p
        const marks = [3000, 8000, 12000].map((t, i) => ({ id: executionId + i, at: start + t, step: i + 1 }))
        const i = marks.findIndex((m) => m.id === checkpointId)
        const messages = [{ id: 'h', role: 'human', content: 'Review' }]
        if (i > 0)
          messages.push({
            id: 'a',
            role: 'ai',
            content: 'Delegated',
            tool_calls: [{ id: 'call', name: 'delegate', args: {} }]
          })
        if (i > 1) messages.push({ id: 'tool', role: 'tool', content: 'Done', tool_call_id: 'call' })
        const item = checkpointId
          ? { id: checkpointId, executionId, values: { count: i, messages }, truncated: false }
          : { executionId, marks, truncated: false, namespace: executionId }
        return { data: { item } }
      }
    },
    { port: 0 }
  )
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1420, height: 970 } })
    const view = page.frameLocator('#remote-view')
    const button = (name) => view.getByRole('button', { name, exact: true })
    const row = (id) => view.locator('[data-trace-row="' + id + '"] button[aria-pressed]')
    const content = view.getByTestId('checkpoint-content')
    const slider = view.getByRole('slider', { name: '回放' })
    const mark = (id) => expect(content).toHaveAttribute('data-checkpoint-id', id)
    await page.goto(preview.url)
    await button('协作图').click()
    await row('assistant').click()
    await button('状态').click()
    await mark('assistant2')
    await expect(view.getByRole('combobox', { name: '检查点' })).toHaveAttribute('data-slot', 'select-trigger')
    await view.getByPlaceholder('搜索状态字段').fill('count')
    await expect(view.locator('[data-state-field="messages"]')).toHaveCount(0)
    await button('消息').click()
    await expect(content.locator('article[data-role="human"]')).toContainText('用户')
    await expect(content.locator('article[data-role="tool"]')).toContainText('工具')
    await expect(content.locator('article')).toHaveCount(3)
    await expect(content).toContainText('↔ #2')
    await content.getByRole('checkbox').click()
    await expect(content.locator('article')).toHaveCount(1)
    await button('上一个检查点').click()
    await mark('assistant1')
    await expect(content.getByRole('checkbox')).toBeChecked()
    await expect(content.locator('article')).toHaveCount(1)
    await button('放大活动记录').click()
    await expect(button('还原活动记录')).toBeVisible()
    await expect(slider).toHaveValue('8000')
    await expect(content).not.toContainText('Done')

    // Reclaim the space along the split axis without resetting the inspector or clock.
    const collapse = button('收起调用树')
    const expand = button('展开调用树')
    const search = view.getByPlaceholder('搜索调用')
    const details = view.getByTestId('trace-details')
    const checkFold = async (axis, gain) => {
      const before = await details.boundingBox()
      await collapse.click()
      await expect(expand).toHaveAttribute('aria-expanded', 'false')
      await expect(search).not.toBeVisible()
      await expect(view.locator('[data-trace-row]')).toHaveCount(0)
      const after = await details.boundingBox()
      assert.ok(after[axis] > before[axis] + gain, axis + ' ' + before[axis] + ' → ' + after[axis])
      await expect(button('消息')).toHaveAttribute('aria-pressed', 'true')
      await expect(content.getByRole('checkbox')).toBeChecked()
      await mark('assistant1')
      await expect(slider).toHaveValue('8000')
    }
    await search.fill('重试')
    await checkFold('width', 180)
    await expand.press('Enter')
    await expect(search).toHaveValue('重试')
    await button('移至右侧').click()
    await checkFold('height', 100)
    await button('移至底部').click()
    await expect(expand).toBeVisible()
    await expand.click()
    await expect(search).toHaveValue('重试')
    await search.fill('')
    await expect(row('assistant')).toHaveAttribute('aria-pressed', 'true')
    await button('状态差异').click()
    await expect(content).toContainText('messages[1]')
    await button('播放').click()
    await button('上一个检查点').click()
    await expect(button('播放')).toBeVisible()
    await mark('assistant0')
    await slider.fill('1000')
    await expect(content).toContainText('尚未到达首个检查点')
    await expect(content).not.toContainText('Delegated')
    await slider.fill('8100')
    await row('demand').click()
    await mark('demand1')
    await button('下一个检查点').click()
    await mark('demand2')
    await expect(slider).toHaveValue('12000')
  } finally {
    await browser.close()
    await preview.close()
  }
})
