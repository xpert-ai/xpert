// The real iframe runs against an isolated host. No platform credentials or runtime actions are used.
import { chromium } from 'playwright'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const { renderRemoteReactIframeHtml } = require('@xpert-ai/plugin-sdk')
const root = dirname(fileURLToPath(import.meta.url))
const umd = (name) =>
    readFileSync(join(dirname(require.resolve(name + '/package.json')), 'umd', name + '.production.min.js'), 'utf8')
const html = renderRemoteReactIframeHtml({
    title: 'Activity center',
    appScript: readFileSync(join(root, 'app.js'), 'utf8'),
    appCss: readFileSync(join(root, 'app.css'), 'utf8'),
    reactUmd: umd('react'),
    reactDomUmd: umd('react-dom')
})
const browser = await chromium.launch()
try {
    const page = await browser.newPage({ viewport: { width: 1120, height: 800 } })
    page.setDefaultTimeout(4500)
    const errors = [],
        reads = [],
        commands = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (r) => r.abort())
    await page.clock.install({ time: new Date('2026-11-20T10:30:00+08:00') })
    const sample = Date.parse('2026-11-20T10:30:00+08:00')
    const date = (n) => new Date(sample - n * 1000).toISOString()
    const host = { id: 'bosi', slug: 'bosi', name: 'Bosi' }
    const items = [
        ['pipeline', '拾账 · 软件交付 SOP', '编程工作台', 'waiting', '编程工作台'],
        ['invocation', '验证记账助手的插件安装', '编程工作台', 'running', 'Codex'],
        ['task', '检查收支分类和导出格式', '编程工作台', 'queued', '软件开发'],
        ['thread', '核对独立验证报告', '软件评审', 'suspected_stale', '软件评审'],
        ['service', '本地预览服务', '软件评审', 'running', 'Node.js'],
        ['thread', '生成今日交付摘要', '软件评审', 'paused', '软件评审']
    ].map(([kind, title, assistant, status, provider], i) => {
        const n = {
            key: kind + '/' + i,
            kind,
            title,
            assistant: { id: assistant, name: assistant, slug: 'demo' },
            status,
            provider,
            attention: i === 0 ? 'human' : null,
            started: date(833 + i * 263),
            updated: date(90 + i * 124)
        }
        return {
            ...n,
            primary: n,
            latest: n.updated,
            project: { id: 'demo', name: '拾账' },
            needsAttention: i === 0 || i === 3,
            category: 'running',
            children: [],
            steps: []
        }
    })
    let lag = 0
    let global = true
    let deny = false
    let empty
    let waitingProjects
    let finishProjects
    const holdProjects = () => {
        waitingProjects = new Promise((resolve) => {
            finishProjects = resolve
        })
    }
    let lastReadCommand
    const capture = async (name) => {
        if (process.env.ACTIVITY_SCREENSHOTS)
            await page.screenshot({ path: join(process.env.ACTIVITY_SCREENSHOTS, name + '.png') })
    }
    await page.exposeFunction('answer', async (m) => {
        if (m.commandKey === 'activity_center_link') {
            commands.push(m.payload)
            return { result: { success: true } }
        }
        const query = m.query ?? m.payload
        lastReadCommand = m.commandKey
        reads.push(query)
        if (query.parameters.scope === 'projects') await waitingProjects
        if (lag) await new Promise((r) => setTimeout(r, lag))
        if (deny) return { result: { success: false, code: 'denied' } }
        if (query.parameters.operation === 'controls')
            return { data: { item: { revision: 'first', pause: true, resume: false, cancel: false } } }
        const item = {
            host: global ? host : { ...host, name: '编程工作台' },
            global,
            canReadProjects: true,
            active: query.parameters.scope === 'projects' ? 2 : 5,
            unknown: 1,
            total: items.length,
            attention: 2,
            incomplete: [],
            items,
            pageSize: 30,
            observedAt: date(-reads.length),
            ...(empty ? { items: [], total: 0, active: 0, ...empty } : {})
        }
        return m.commandKey ? { result: { success: true, data: { item } } } : { data: { item } }
    })
    await page.setContent('<style>*{margin:0}iframe{width:100%;height:100vh;border:0;display:block}</style>')
    await page.evaluate(() => {
        window.addEventListener('message', async (e) => {
            const m = e.data
            if (
                e.source !== document.querySelector('iframe')?.contentWindow ||
                m.channel !== 'xpertai.remote_component'
            )
                return
            const send = (type, body) =>
                e.source.postMessage(
                    { channel: m.channel, type, protocolVersion: 1, instanceId: 'remote', scopeRevision: 1, ...body },
                    '*'
                )
            if (m.type === 'ready') return send('init', window.boot)
            if (!m.requestId) return
            const reply = await window.answer(m)
            send(reply.result ? 'result' : 'data', { requestId: m.requestId, ...reply })
        })
    })
    const frame = page.frameLocator('iframe')
    const button = (name) => frame.getByRole('button', { name, exact: true })
    const settle = async (ms = 80) => {
        await page.waitForTimeout(ms)
    }
    const load = async (parameters = {}, mode = 'light', locale = 'zh-Hans') => {
        await page.evaluate(
            ({ html, parameters, mode, locale }) => {
                const tokens =
                    mode === 'dark'
                        ? {
                              colorBackground: '#121316',
                              colorForeground: '#f5f5f6',
                              colorMuted: '#25262b',
                              colorMutedForeground: '#acb1bd',
                              colorBorder: '#37383e',
                              colorInput: '#37383e',
                              colorPrimary: '#f1f1f3',
                              colorPrimaryForeground: '#16181b',
                              colorInfo: '#88b8ff',
                              colorWarning: '#f5b863',
                              colorDestructive: '#ff8e8e',
                              colorSuccess: '#67ddad'
                          }
                        : { colorPrimary: '#18181b', colorInfo: '#2563eb' }
                window.boot = {
                    locale,
                    manifest: { key: 'platform.activity-center__runs' },
                    initialQuery: { parameters },
                    theme: { mode, tokens }
                }
                document.body.innerHTML = '<iframe sandbox="allow-scripts"></iframe>'
                document.querySelector('iframe').srcdoc = html
            },
            { html, parameters, mode, locale }
        )
        await frame.getByText('拾账 · 软件交付 SOP', { exact: true }).first().waitFor()
        await settle()
        const surface = await frame.locator('main').evaluate((el) => getComputedStyle(el).backgroundColor)
        assert.equal(surface, mode === 'dark' ? 'rgb(18, 19, 22)' : 'rgb(255, 255, 255)')
    }
    const width = async (w) => {
        await page.setViewportSize({ width: w, height: 800 })
        await settle()
        assert(await frame.locator('main').evaluate((el) => el.scrollWidth <= el.clientWidth), 'no horizontal overflow')
    }
    await load()
    assert.equal(reads.length, 1)
    const sameRow = async (...locators) => {
        const centers = await Promise.all(
            locators.map((l) =>
                l.evaluate((el) => {
                    const rect = el.getBoundingClientRect()
                    return rect.y + rect.height / 2
                })
            )
        )
        assert(Math.max(...centers) - Math.min(...centers) <= 2, 'toolbar controls align in one row')
    }
    const grouping = frame.getByRole('combobox', { name: '分组', exact: true })
    const filtering = frame.getByRole('combobox', { name: '筛选', exact: true })
    const active = (n) => frame.getByText('活跃 ' + n, { exact: true })
    const search = frame.getByRole('searchbox')
    await sameRow(search, active(5), grouping, filtering)
    await capture('list')
    await page.locator('iframe').evaluate((el) => (el.style.display = 'none'))
    await settle()
    await page.locator('iframe').evaluate((el) => (el.style.display = 'block'))
    await settle()
    assert.equal(reads.length, 1)
    const tab = (name) => frame.getByRole('tab', { name, exact: true })
    await tab('我的运行').click()
    await grouping.click()
    await frame.getByRole('option', { name: '按执行器分组' }).click()
    await settle()
    assert.equal(reads.length, 1)
    await page.clock.fastForward(11000)
    await settle()
    assert.equal(reads.length, 2)
    await page.clock.fastForward(11000)
    await settle()
    assert.equal(reads.length, 2)
    await button('暂停自动刷新').click()
    await page.clock.fastForward(60000)
    await settle()
    assert.equal(reads.length, 2)
    lag = 240
    await button('刷新').click()
    assert(await frame.getByText('拾账 · 软件交付 SOP', { exact: true }).first().isVisible())
    await settle(350)
    assert.equal(reads.length, 3)
    assert.equal(commands.length, 1)
    lag = 0
    await button('恢复自动刷新').click()
    await button('历史记录').click()
    await settle()
    const history = reads.length
    assert.equal(reads.at(-1).parameters.mode, 'history')
    await page.clock.fastForward(91000)
    await settle()
    assert.equal(reads.length, history)
    await button('当前运行').click()
    await settle()
    await search.fill('拾')
    await search.fill('拾账')
    await settle(420)
    assert.equal(reads.length, history + 2)
    assert.equal(reads.at(-1).search, '拾账')
    await page.locator('iframe').evaluate((el) => (el.style.display = 'none'))
    await settle()
    const hidden = reads.length
    await page.clock.fastForward(60000)
    await settle()
    assert.equal(reads.length, hidden)
    await page.locator('iframe').evaluate((el) => (el.style.display = 'block'))
    await settle(180)
    assert.equal(reads.length, hidden + 1)
    deny = true
    await button('刷新').click()
    await button('重新读取').waitFor()
    assert.equal(await frame.getByText('拾账 · 软件交付 SOP', { exact: true }).count(), 0)
    deny = false
    await button('重新读取').click()
    await frame.getByText('拾账 · 软件交付 SOP', { exact: true }).first().waitFor()
    assert.equal(reads.at(-1).search, '拾账')
    await width(390)
    await sameRow(search, grouping, filtering)
    assert(
        await frame
            .getByText('拾账 · 软件交付 SOP', { exact: true })
            .first()
            .evaluate((el) => el.clientWidth > 96),
        'visible title on narrow screens'
    )
    await capture('narrow')
    await width(320)
    await sameRow(search, grouping, filtering)
    await width(1120)
    await load()
    const original = reads.length
    const quick = frame.getByRole('button', { name: /核对独立验证报告/ }).first()
    holdProjects()
    await tab('可读项目').click()
    await frame.locator('[aria-busy=true]').waitFor()
    await settle()
    assert.equal(await active(5).count(), 0, 'no personal totals in project scope')
    await tab('我的运行').click()
    assert(await active(5).isVisible())
    await tab('可读项目').click()
    await settle()
    finishProjects()
    await quick.waitFor()
    assert(await active(2).isVisible())
    assert.equal(reads.at(-1).parameters.scope, 'projects')
    for (const name of ['我的运行', '可读项目', '我的运行']) {
        await tab(name).click()
        assert(await quick.isVisible(), 'switching back paints the prior list immediately')
        assert(await active(name === '我的运行' ? 5 : 2).isVisible(), 'use totals from the selected scope')
        assert.equal(await frame.locator('[aria-busy=true]').count(), 0)
        await settle()
    }
    assert.equal(reads.length, original + 1, 'one load per scope, no reload on repeated switches')
    assert.equal(await frame.locator('button:not([data-slot]), select, details, input:not([data-slot])').count(), 0)
    await capture('cached')
    await page.clock.fastForward(11000)
    await settle()
    assert.equal(reads.length, original + 2, 'returning to a cached tab preserves automatic updates')
    assert.equal(reads.at(-1).parameters.scope, 'mine')
    await load()
    holdProjects()
    const prior = reads.length
    await tab('可读项目').click()
    await settle()
    assert.equal(reads.length, prior + 1)
    await tab('我的运行').click()
    finishProjects()
    await settle()
    assert(await active(5).isVisible(), 'a late result must not replace the visible scope')
    await tab('可读项目').click()
    assert(await active(2).isVisible(), 'a late result is ready on return to its own scope')
    await settle()
    assert.equal(reads.length, prior + 1, 'keep the response when switching away mid-request')
    const beforeDrawer = commands.length
    await width(480)
    await load({ compact: true })
    assert.equal(lastReadCommand, 'activity_center_read')
    await capture('drawer')
    const drawer = reads.length
    for (const [ms, expected] of [
        [11000, 1],
        [21000, 2],
        [18000, 2],
        [13000, 3]
    ]) {
        await page.clock.fastForward(ms)
        await settle()
        assert.equal(reads.length, drawer + expected)
    }
    assert.equal(commands.length, beforeDrawer)
    await width(320)
    await load({ compact: true }, 'dark', 'en-US')
    await capture('small')
    assert(await frame.locator('h1').evaluate((el) => el.scrollWidth <= el.clientWidth), 'drawer title fits on mobile')
    await width(1100)
    global = false
    await load({}, 'dark')
    await capture('assistant')
    const beforeHistory = reads.length
    items.unshift({ ...items[3], key: 'thread/first', primary: { ...items[3].primary, key: 'thread/first' } })
    await button('历史记录').click()
    await settle(220)
    assert.equal(reads.length, beforeHistory + 1, 'the default assistant detail shares the history request')
    empty = {}
    await button('当前运行').click()
    await frame.getByText('该助手当前没有相关运行', { exact: true }).waitFor()
    await button('查看历史记录').click()
    await frame.getByText('该助手暂无可查看的历史记录', { exact: true }).waitFor()
    empty = { incomplete: ['thread'], limited: ['thread'], scanLimit: 500 }
    await button('刷新').click()
    await frame.getByText(/各显示最近 500 条记录/).waitFor()
    assert.equal(await frame.getByText(/暂时不可用/).count(), 0)
    await frame.getByText('已读取的记录中没有匹配项').waitFor()
    empty = { incomplete: ['task'], limited: [] }
    await button('刷新').click()
    await button('重新读取').waitFor()
    assert.equal(await frame.getByText(/以下来源暂时不可用/).count(), 1)
    assert.equal(await frame.getByText(/各显示最近/).count(), 0)
    empty = undefined
    global = true
    for (const owner of [items[3].assistant, host]) {
        const thread = { id: 'example', conversation: 'sample', assistant: owner }
        const primary = { ...items[0].primary, assistant: owner, thread, run: 'sample-run' }
        items[0] = { ...items[0], ...primary, primary }
        await load()
        const start = reads.length
        await frame
            .getByRole('button', { name: /核对独立验证报告/ })
            .first()
            .click()
        await button('查看执行').click()
        await frame.getByRole('heading', { name: '核对独立验证报告' }).waitFor()
        await settle()
        const checks = reads.slice(start).filter((query) => query.parameters.operation === 'controls')
        assert.equal(checks.length, owner.id === host.id ? 1 : 0, 'control checks stay on the owning Assistant')
        if (owner.id === host.id) {
            await button('暂停本次执行').click()
            const confirmation = frame.getByRole('alertdialog')
            await confirmation.waitFor()
            await confirmation.getByRole('button', { name: '返回', exact: true }).click()
            await confirmation.waitFor({ state: 'hidden' })
            assert(await button('暂停本次执行').isVisible())
            assert.equal(reads.length, start + 1, 'dismissing the dialog sends no action')
        } else {
            assert.equal(await button('暂停本次执行').count(), 0)
        }
    }
    assert.deepEqual(errors, [])
    console.log(
        'PASS activity iframe, scoped reads, timer backoff, hidden workbench, history, refresh, debounce, responsive layout, control dialog'
    )
} finally {
    await browser.close()
}
