import { chromium, expect } from '@playwright/test'
import { startRemoteViewPreview } from '../remote-view-preview/preview-host.mjs'
import config from '../../packages/server-ai/src/chat-conversation/conversation-map/remote-components/conversation-map/trace.preview.config.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'

test('the three tabs keep the same panels, camera and list without reopening the host or reloading data', async () => {
  const state = structuredClone(config.state)
  const { conversationId, threadId, messageId } = state.execution
  const parameters = { ...state.preferences, mode: 'tree', trailMessageId: undefined, trailPanel: 'closed' }
  const reads = [],
    navigations = [],
    saved = []
  const preview = await startRemoteViewPreview(
    {
      ...config,
      state,
      logStartup: false,
      hostContext: { ...config.hostContext, initialQuery: { parameters } },
      handleEvent(message) {
        if (message.type === 'saveViewState') saved.push(message.state)
      },
      async handleRequest(message, context) {
        if (message.commandKey === 'workbench.navigation.open') navigations.push(message.payload)
        const p = message.query?.parameters
        const result = await config.handleRequest(message, context)
        if (!p) return result
        if (p.operation !== 'runningThreads') reads.push(p)
        if (p.operation) return result
        const item = result.data.item
        item.nodes = item.nodes.map((node) => {
          if (node.kind === 'conversation') return { ...node, title: 'R18' }
          if ((node.kind === 'segment' && node.segmentThreads.length === 1 && node.current) || node.kind === 'turn')
            return {
              ...node,
              answer: 'R19',
              capabilities: [...new Set([...node.capabilities, 'inspect'])],
              reply: { messageId, status: 'success', executionId: 'assistant' }
            }
          return node
        })
        if (p.threadId) {
          const [turn] = item.nodes
          for (let n = 0; n < 22; n++)
            item.nodes.push({ ...turn, id: 'q' + n, reply: undefined, title: 'Question ' + n })
        }
        return result
      }
    },
    { port: 0 }
  )
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1350, height: 925 } })
    page.setDefaultTimeout(4500)
    const view = page.frameLocator('#remote-view')
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    const active = view.getByRole('tabpanel')
    const btn = (name, root = active) => root.getByRole('button', { name, exact: true })
    const tab = (name) => view.getByRole('tab', { name, exact: true }).click()
    const reply = active.locator('[data-reply-id="' + messageId + '"]')
    const replay = btn('回放', reply)
    // Mirror the generic host's tab-scoped preferences without touching the entry URL.
    await page.addInitScript(() => {
      if (window !== window.top) return
      window.addEventListener(
        'message',
        (event) => {
          if (event.source !== document.querySelector('#remote-view')?.contentWindow) return
          if (event.data.type === 'saveViewState')
            sessionStorage.setItem('previewState', JSON.stringify(event.data.state))
          if (event.data.type === 'ready')
            initMessage.viewState = JSON.parse(sessionStorage.getItem('previewState') ?? 'null')
        },
        true
      )
    })
    await page.goto(preview.url)
    const entryUrl = page.url()
    await expect(replay).toBeEnabled()
    const map = view.locator('.react-flow__viewport').first()
    const original = await map.elementHandle()
    const camera = () => map.evaluate((el) => el.style.transform)
    const before = await camera()
    await active.locator('.react-flow__controls-zoomin').click()
    await expect.poll(camera).not.toEqual(before)
    await tab('列表')
    await expect.poll(() => saved.at(-1)?.mode).toBe('list')
    await expect(replay).toBeEnabled()
    const list = await active.locator('ul').first().elementHandle()
    const scrolled = await list.evaluate((el) => {
      el.parentElement.scrollTop = 125
      return el.parentElement.scrollTop
    })
    assert.ok(scrolled > 0)
    await tab('生长树')
    await expect(view.getByTestId('trail-tree')).toBeVisible()
    const tree = await view.getByTestId('trail-tree').elementHandle()
    await expect.poll(() => reads.some((r) => r.operation === 'trail' && !r.messageId)).toBe(true)
    const inactive = view.locator('[role="tabpanel"][data-state="inactive"]')
    await expect(inactive).toHaveCount(2)
    for (const panel of await inactive.all()) {
      await expect(panel).toHaveCSS('opacity', '0')
      await expect(panel).toHaveAttribute('inert', '')
    }
    const initial = reads.length
    const zoom = await camera()
    for (let i = 0; i < 2; i++) {
      await tab('脉络图')
      assert.ok(await original.evaluate((el) => el.isConnected))
      assert.equal(await camera(), zoom)
      await tab('列表')
      assert.equal(await list.evaluate((el) => el.parentElement.scrollTop), scrolled)
      await tab('生长树')
      assert.ok(await tree.evaluate((el) => el.isConnected))
      await expect(active).toHaveCount(1)
    }
    assert.deepEqual(reads.slice(initial), [])
    assert.deepEqual(navigations, [])
    await tab('脉络图')
    await btn('执行树', reply).click()
    await expect(btn('执行树')).toHaveAttribute('aria-pressed', 'true')
    await expect(view.getByTestId('trace-activity')).toBeVisible()
    const target = reads.filter((r) => r.operation === 'trail').at(-1)
    assert.deepEqual([target.conversationId, target.threadId, target.messageId], [conversationId, threadId, messageId])
    await btn('返回脉络图').click()
    assert.equal(await camera(), zoom)
    await tab('列表')
    await btn('协作图', reply).click()
    await expect(btn('协作图')).toHaveAttribute('aria-pressed', 'true')
    await btn('返回列表').click()
    await replay.click()
    await expect(btn('暂停')).toBeVisible()
    await btn('暂停').click()
    await btn('收起调用树').click()
    const slider = view.getByRole('slider', { name: '回放' })
    await slider.fill('8300')
    await tab('脉络图')
    await tab('生长树')
    await expect(btn('展开调用树')).toBeVisible()
    await expect(slider).toHaveValue('8300')
    await btn('移至右侧').click()
    await expect.poll(() => saved.at(-1)?.trailPanel).toBe('right')
    assert.equal(saved.at(-1).trailPresentation, 'collaboration')
    assert.equal(saved.at(-1).trailMessageId, messageId)
    assert.equal(saved.at(-1).mode, 'growth')
    assert.equal(saved.at(-1).mapMode, 'tree')
    assert.equal(saved.at(-1).autoplay, undefined)
    await expect(slider).toHaveValue('8300')
    await btn('返回列表').click()
    await expect(replay).toBeEnabled()
    assert.deepEqual(navigations, [])
    const count = reads.length
    await btn('刷新').click()
    await expect.poll(() => reads.length).toBeGreaterThan(count)
    await tab('生长树')
    await expect.poll(() => saved.at(-1)?.mode).toBe('growth')
    assert.equal(page.url(), entryUrl)
    assert.deepEqual(navigations, [])
    await page.reload()
    await expect(btn('协作图')).toHaveAttribute('aria-pressed', 'true')
    await expect(btn('移至底部')).toBeVisible()
    await expect(btn('展开调用树')).toBeVisible()
    await expect(slider).toHaveValue('18000')
    assert.equal(reads.filter((r) => r.operation === 'trail').at(-1).messageId, messageId)
    assert.equal(page.url(), entryUrl)
    assert.deepEqual(navigations, [])
    assert.deepEqual(errors, [])
  } finally {
    await browser.close()
    await preview.close()
  }
})

test('hidden panes pause execution and checkpoint reads, then resume at the existing cursor', async () => {
  const calls = []
  const preview = await startRemoteViewPreview(
    {
      ...config,
      logStartup: false,
      state: { ...structuredClone(config.state), demoTime: 9 },
      async handleRequest(message, context) {
        const p = message.query?.parameters
        if (p?.operation === 'traceCheckpoints') {
          calls.push(p)
          return { data: { item: { executionId: p.executionId, namespace: '', marks: [], truncated: false } } }
        }
        if (['trail', 'traceSnapshot', 'traceChanges'].includes(p?.operation)) calls.push(p)
        return config.handleRequest(message, context)
      }
    },
    { port: 0 }
  )
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1420, height: 970 } })
    await page.clock.install()
    await page.goto(preview.url)
    const view = page.frameLocator('#remote-view')
    const tab = (name) => view.getByRole('tab', { name, exact: true }).click()
    const checkpoints = () => calls.filter((p) => p.operation === 'traceCheckpoints').length
    const ticks = () => calls.filter((p) => p.operation === 'traceChanges')
    await view.getByRole('button', { name: '消息', exact: true }).click()
    await expect.poll(checkpoints).toBe(1)
    await expect.poll(() => ticks().length).toBeGreaterThan(0)
    const cursor = ticks().at(-1).cursor
    assert.ok(cursor > 0)
    await tab('列表')
    const before = calls.length
    await page.clock.fastForward(16000)
    await page.waitForTimeout(100)
    assert.equal(calls.length, before)
    await tab('生长树')
    await expect.poll(checkpoints).toBe(2)
    await expect
      .poll(() => calls.slice(before).some((p) => p.operation === 'traceSnapshot' && p.cursor === cursor))
      .toBe(true)
    await expect(view.getByRole('button', { name: '消息', exact: true })).toHaveAttribute('aria-pressed', 'true')
    const visibility = async (visible) =>
      page.evaluate((visible) => {
        document
          .getElementById('remote-view')
          .contentWindow.postMessage({ ...initMessage, type: 'visibility', visible }, '*')
      }, visible)
    await visibility(false)
    await page.waitForTimeout(100)
    const hidden = calls.length
    await page.clock.fastForward(16000)
    await page.waitForTimeout(100)
    assert.equal(calls.length, hidden)
    await visibility(true)
    await expect.poll(checkpoints).toBe(3)
  } finally {
    await browser.close()
    await preview.close()
  }
})
