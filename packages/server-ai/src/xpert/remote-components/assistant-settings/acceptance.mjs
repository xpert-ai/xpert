// Render the built iframe with a deterministic parent. This fixture has no platform credentials or network access.
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const here = dirname(fileURLToPath(import.meta.url))
const read = (file) => readFileSync(file, 'utf8')
const en = JSON.parse(read(join(here, 'src/locales/en.json')))
const zh = JSON.parse(read(join(here, 'src/locales/zh-Hans.json')))
assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
const variables = (text) => (text.match(/\{\w+\}/g) ?? []).sort()
for (const [key, value] of Object.entries(en)) {
    assert.ok(value.trim() && zh[key].trim(), key)
    assert.deepEqual(variables(value), variables(zh[key]), key)
}
const sdk = buildSync({
    entryPoints: [join(here, '../../../../../plugin-sdk/src/lib/view-extension/remote-component-html.ts')],
    format: 'esm',
    write: false
})
const { renderRemoteReactIframeHtml } = await import(
    'data:text/javascript;base64,' + Buffer.from(sdk.outputFiles[0].contents).toString('base64')
)
const html = renderRemoteReactIframeHtml({
    title: 'Assistant settings',
    reactUmd: read(join(dirname(require.resolve('react/package.json')), 'umd/react.production.min.js')),
    reactDomUmd: read(join(dirname(require.resolve('react-dom/package.json')), 'umd/react-dom.production.min.js')),
    appScript: read(join(here, 'app.js')),
    appCss: read(join(here, 'app.css'))
})
const browser = await chromium.launch({ headless: true })
const page = await browser.newPage({ viewport: { width: 1050, height: 780 } })
page.setDefaultTimeout(5000)
const errors = []
page.on('pageerror', (err) => {
    errors.push(err)
    console.error(err.message)
})
await page.route('**/*', (r) => r.abort())
await page.route('https://example.test/demo-icon.svg', (r) =>
    r.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><circle cx="8" cy="8" r="7"/></svg>'
    })
)
try {
    await page.setContent(
        '<style>* {margin:0;border:0} iframe {width:100%;height:100vh}</style><iframe sandbox="allow-scripts"></iframe>'
    )
    await page.evaluate((html) => {
        const frame = document.querySelector('iframe')
        const general = { title: 'Assistant', description: '', avatar: null, tags: [] }
        const primary = { model: 'demo', copilotId: 'cp', modelType: 'llm' }
        const values = {
            general,
            models: { primary, allowed: [] },
            conversation: {
                opener: { enabled: true, message: 'Hello', questions: [] },
                frequentQuestions: false,
                suggestion: { enabled: false, prompt: '' },
                title: { enabled: false, instruction: '' }
            },
            workbench: { initialLayout: 'two-columns', defaultViewKey: null, messagePresentation: null },
            files: { enabled: true, maxNum: 3, fileTypes: ['image'] },
            speech: { ttsEnabled: false, sttEnabled: false, ttsModel: null, sttModel: null },
            memory: { enabled: false, summary: { enabled: false, maxMessages: 100, retainMessages: 90, prompt: '' } },
            runtime: { recursionLimit: 80 }
        }
        const graph = {
            agents: [
                {
                    primary: true,
                    key: 'main',
                    title: 'Main',
                    description: '',
                    prompt: '',
                    required: true,
                    disableMessageHistory: false,
                    copilotModel: null,
                    middlewares: []
                }
            ],
            skills: [{ id: 'one', name: 'Research' }],
            attached: [],
            experts: [{ id: 'external', title: 'Analyst' }],
            providers: [
                {
                    name: 'skills',
                    label: 'Skills',
                    skills: true,
                    schema: { properties: { skills: { type: 'array', 'x-ui': { component: 'skills-select' } } } }
                },
                {
                    name: 'context',
                    label: 'Context',
                    skills: false,
                    schema: { properties: { size: { type: 'number' } } }
                }
            ]
        }
        const resources = {
            settings: {
                values,
                id: 'assistant',
                name: 'analyst',
                workspaceDataScope: 'user',
                revision: '1',
                hasDraft: false,
                pending: false,
                bound: true,
                canConnect: true
            },
            tags: [{ id: 'example', name: 'Work' }],
            models: [
                {
                    ...primary,
                    label: 'Demo Plus',
                    display: {
                        provider: { id: 'demo', label: 'Demo provider', iconUrl: 'https://example.test/demo-icon.svg' },
                        connectionName: 'Lab',
                        contextWindow: 128000,
                        features: ['vision', 'multi-tool-call', 'tool-call', 'agent-thought']
                    }
                },
                {
                    ...primary,
                    copilotId: 'spare',
                    label: 'Demo Plus',
                    display: {
                        provider: { id: 'demo', label: 'Demo provider', iconUrl: 'https://example.test/demo-icon.svg' },
                        connectionName: 'Backup'
                    }
                },
                {
                    model: 'vendor/chat-2',
                    copilotId: 'east',
                    modelType: 'llm',
                    label: 'Chat Two',
                    display: {
                        provider: { id: 'example', label: 'Example AI', iconUrl: 'https://example.test/missing.svg' },
                        connectionName: 'East team',
                        features: ['structured-output']
                    }
                },
                ...['12345678-west', '92345678-east'].map((copilotId) => ({
                    ...primary,
                    copilotId,
                    label: 'Same model',
                    display: { provider: { id: 'unnamed', label: 'Test provider' } }
                })),
                { model: 'legacy', copilotId: 'old', modelType: 'llm', provider: 'Legacy', providerKey: 'classic' }
            ],
            views: [
                {
                    key: 'code_review.provider__code_review.workspace',
                    title: 'Review',
                    icon: {
                        type: 'svg',
                        value: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="4" fill="currentColor"/></svg>'
                    }
                },
                { key: 'platform.event-inbox__inbox', title: 'Inbox', icon: { type: 'emoji', value: '📥' } },
                {
                    key: 'colored',
                    title: 'Colored',
                    icon: {
                        type: 'svg',
                        value: '<svg xmlns="http://www.w3.org/2000/svg"><circle cx="8" cy="8" r="4" fill="green"/></svg>'
                    }
                },
                { key: 'plain', title: 'Plain' }
            ],
            rules: [{ name: 'temperature', label: 'Temperature', type: 'float', min: 0, max: 2, default: 0.5 }],
            capabilities: {
                options: [{ key: 'realtime-voice', label: 'Voice', required: false, available: true }],
                selected: ['realtime-voice'],
                revision: '1',
                canInstall: true,
                modelAvailable: true,
                providers: [],
                realtimeVoice: { modelId: 'live-a', voice: 'amber' },
                realtimeModels: [
                    {
                        id: 'live-a',
                        label: 'Voice A',
                        voices: [{ id: 'amber', label: 'Amber' }],
                        defaultVoice: 'amber'
                    },
                    {
                        id: 'live-b',
                        label: 'Voice B',
                        display: { provider: { id: 'sample', label: 'Sample' } },
                        voices: [{ id: 'coral', label: 'Coral' }],
                        defaultVoice: 'coral'
                    }
                ]
            },
            assistant: {
                providers: [
                    { name: 'qr', label: 'QR', quick: {}, exists: false, enabled: false, config: {}, instructions: '' },
                    { name: 'custom', label: 'Custom', exists: false, enabled: false, config: {}, instructions: '' }
                ]
            },
            statistics: { conversations: 10, tasks: 3, series: [{ date: new Date().toISOString(), count: 5 }] },
            personalization: { bindingId: 'b', soul: '', profile: '' },
            middleware: graph,
            skills: graph,
            subagents: graph,
            externalExperts: graph
        }
        const base = { protocolVersion: 1, instanceId: 'test', channel: 'xpertai.remote_component', scopeRevision: 1 }
        const send = (msg) => frame.contentWindow.postMessage({ ...base, ...msg }, '*')
        window.calls = []
        window.send = send
        window.addEventListener('message', ({ data: m }) => {
            if (m.channel !== base.channel) return
            window.calls.push(m)
            if (m.type === 'ready')
                return send({
                    type: 'init',
                    locale: 'en',
                    initialQuery: { selectionId: 'assistant', parameters: { section: 'general' } }
                })
            if (!m.requestId || m.type === 'closePrepared') return
            function reply(data) {
                send({ type: 'result', requestId: m.requestId, data })
            }
            if (m.type === 'requestData') {
                const { resource, modelType } = m.query.parameters
                if (resource === 'models' && modelType !== 'llm')
                    return reply({
                        item: modelType === 'tts' ? [{ modelType, model: 'Speak', copilotId: 'speaker' }] : []
                    })
                const item = resources[resource]
                if (!item) throw Error('Unexpected resource')
                return reply({ item })
            }
            if (m.type === 'executeFileAction') return reply({ success: true, data: { url: '/avatar.png' } })
            if (m.type === 'invokeClientCommand') return reply({ success: true })
            if (m.type !== 'executeAction') throw Error(m.type)
            const { actionKey: key, input } = m
            if (key === 'save') {
                if (window.conflict) return reply({ success: false, failure: { code: 'conflict' } })
                Object.assign(values, input.changes)
                resources.settings.hasDraft = true
                resources.settings.revision = String(+resources.settings.revision + 1)
                resources.capabilities.revision = resources.settings.revision
                return reply({ success: true, data: { revision: resources.settings.revision } })
            }
            if (key === 'publish') resources.settings.hasDraft = false
            if (key === 'connection' && input.operation === 'begin')
                return reply({
                    success: true,
                    data: {
                        id: 'session',
                        authorizationUrl: 'https://example.invalid/auth',
                        expiresAt: Date.now() + 30000,
                        intervalSeconds: 1
                    }
                })
            if (key === 'connection' && input.operation === 'poll')
                return reply({ success: true, data: { status: 'authorized' } })
            return reply({ success: true, data: {} })
        })
        frame.srcdoc = html
    }, html)
    const frame = page.frameLocator('iframe')
    const button = (name) => frame.getByRole('button', { name, exact: true })
    const assertHugeicons = async (context) => {
        const otherIcons = await frame
            .locator('svg:not([data-icon-provider="hugeicons"]), [style*="mask-image"], [style*="background-image"]')
            .evaluateAll((nodes) => nodes.map((node) => node.outerHTML.slice(0, 145)))
        assert.deepEqual(otherIcons, [], context)
    }
    const nav = async (name) => {
        await frame.locator('nav').getByRole('button', { name, exact: true }).click()
        await frame.getByRole('heading', { name, exact: true, level: 2 }).waitFor()
        await frame.locator('[data-settings-body] .animate-pulse').first().waitFor({ state: 'hidden' })
        assert.equal(await frame.getByRole('alert').count(), 0, name)
        await assertHugeicons(name)
    }
    const title = frame.getByLabel('Display name', { exact: true })
    await title.waitFor()
    await frame.getByText(en.isolatedByUser, { exact: true }).waitFor()
    const search = frame.getByPlaceholder(en.findSetting)
    const sidebar = frame.locator('aside [data-slot="card"]')
    const navigation = sidebar.getByRole('navigation')
    await navigation.waitFor()
    await page.setViewportSize({ width: 768, height: 740 })
    assert.equal(await navigation.evaluate((n) => n.clientHeight >= n.scrollHeight), true)
    await page.setViewportSize({ width: 1050, height: 780 })
    const menuIcons = await sidebar
        .locator('nav button > svg')
        .evaluateAll((nodes) =>
            nodes.map((el) => [el.dataset.iconProvider, el.dataset.iconName, el.getAttribute('stroke-width')])
        )
    assert.deepEqual(
        menuIcons,
        [
            'Settings',
            'Box',
            'MessageSquare',
            'Palette',
            'Paperclip',
            'Mic',
            'Database',
            'Zap',
            'Users',
            'Hierarchy',
            'Lightbulb',
            'Puzzle',
            'Bot',
            'Sparkles',
            'ChartHistogram'
        ].map((name) => ['hugeicons', name, '1.5'])
    )
    await search.fill(zh['section.memory'])
    assert.equal(await frame.locator('nav').getByRole('button').count(), 1)
    await button(en['section.memory']).waitFor()
    await search.clear()
    await title.fill('New name')
    await nav('File uploads')
    await button(en.increase).click()
    assert.equal(await frame.getByRole('spinbutton').inputValue(), '4')
    await button(en.decrease).click()
    assert.equal(await frame.getByRole('spinbutton').inputValue(), '3')
    await frame.getByRole('checkbox', { name: en.document }).click()
    await frame.getByText(en.selectedCount.replace('{number}', '2'), { exact: true }).waitFor()
    await frame.getByRole('spinbutton').fill('11')
    await button('Save draft').click()
    await frame.getByRole('alert').waitFor()
    await frame.getByRole('spinbutton').fill('6')
    await nav('General')
    assert.equal(await title.inputValue(), 'New name')
    await page.evaluate(() =>
        window.send({ type: 'editorEvent', kind: 'prepareClose', requestId: 'close', resourceId: 'assistant' })
    )
    await page.waitForFunction(() => window.calls.some((c) => c.type === 'closePrepared' && c.ready === false))
    await button('Save draft').click()
    await frame.getByText('Draft saved.', { exact: false }).waitFor()
    await button('Publish').click()
    await button('Confirm').waitFor()
    await assertHugeicons('Publish dialog')
    await button('Confirm').click()
    await page.waitForFunction(() => window.calls.some((c) => c.commandKey === 'assistant_settings_published'))
    for (const name of [
        'General',
        'Models',
        'Conversation',
        'Appearance',
        'File uploads',
        'Voice & calls',
        'Memory & context',
        'Capabilities',
        'External experts',
        'Subagents',
        'Skills',
        'Middleware',
        'Triggers & connections',
        'Personalization',
        'Usage'
    ])
        await nav(name)
    const heatmap = frame.getByRole('radiogroup', { name: en.messageActivity })
    const firstDay = heatmap.getByRole('radio').first()
    await firstDay.click()
    assert.equal(
        await frame.locator('[aria-live="polite"]').last().textContent(),
        await firstDay.getAttribute('aria-label')
    )
    await frame.getByRole('heading', { name: en.weekly }).waitFor()
    await nav('Models')
    const primary = button(en.primaryModel)
    const modelSearch = frame.getByPlaceholder(en.searchModels)
    const modelItems = frame.locator('[data-slot="command-item"]')
    const catalogCount = () =>
        page.evaluate(
            () =>
                window.calls.filter(
                    (c) => c.query?.parameters?.resource === 'models' && c.query.parameters.modelType === 'llm'
                ).length
        )
    const brandIcon = '[data-slot="avatar-image"][src="https://example.test/demo-icon.svg"]'
    const fallbackIcon = '[data-slot="avatar-fallback"] svg[data-icon-name="Boxes"]'
    await primary.locator(brandIcon).waitFor()
    await primary.getByText('128K context').waitFor()
    await primary.getByText(en.modelParallel).waitFor()
    assert.equal(await primary.getByText(en.modelTools, { exact: true }).count(), 0)
    const reads = await catalogCount()
    await primary.click()
    await modelSearch.waitFor()
    await frame.locator('[data-slot=command-input]:focus').waitFor()
    assert.equal(await modelItems.count(), 2)
    await modelItems.filter({ hasText: 'Lab' }).and(frame.locator('[data-checked=true]')).waitFor()
    await frame
        .getByRole('button', { name: /Demo provider/ })
        .locator(brandIcon)
        .waitFor()
    await frame.locator('[cmdk-group-heading]').locator(brandIcon).waitFor()
    await frame
        .getByRole('button', { name: /Example AI/ })
        .locator(fallbackIcon)
        .waitFor()
    await frame
        .getByRole('button', { name: /Test provider/ })
        .locator(fallbackIcon)
        .waitFor()
    await assertHugeicons('Model cascader')
    await frame.getByRole('button', { name: /All providers/ }).click()
    assert.equal(await modelItems.count(), 6)
    await modelItems.filter({ hasText: 'Connection · 12345678' }).waitFor()
    await modelSearch.fill('92345678')
    await modelItems.filter({ hasText: 'Connection · 92345678' }).waitFor()
    assert.equal(await modelItems.count(), 1)
    await modelSearch.clear()
    const exampleProvider = frame.getByRole('button', { name: /Example AI/ })
    await exampleProvider.click()
    await exampleProvider.press('ArrowRight')
    await frame.locator('[data-slot=command-input]:focus').waitFor()
    assert.equal(await modelItems.count(), 1)
    await modelSearch.fill('not-in-catalog')
    await frame.getByText(en.noMatchingModels).waitFor()
    await modelSearch.fill('backUP demo')
    await modelItems.filter({ hasText: 'Backup' }).waitFor()
    assert.equal(await modelItems.count(), 1)
    await modelSearch.press('Enter')
    await primary.getByText(/Backup/).waitFor()
    await primary.click()
    await modelSearch.fill('east  CHAT-2 example')
    await modelItems.filter({ hasText: 'Chat Two' }).click()
    await primary.getByText('Chat Two').waitFor()
    await primary.locator(fallbackIcon).waitFor()
    assert.equal(await primary.locator(brandIcon).count(), 0)
    await button(en.modelParameters).click()
    const temperature = frame.getByRole('spinbutton')
    await temperature.fill('0.7')
    await primary.click()
    await modelItems.filter({ hasText: 'Chat Two' }).click()
    assert.equal(await temperature.inputValue(), '0.7')
    await button(en.addModel).click()
    const second = button(en.modelNumber.replace('{number}', '1'))
    await second.click()
    await modelItems.filter({ hasText: 'Connection · 92345678' }).click()
    await second.getByText(/92345678/).waitFor()
    assert.equal(await catalogCount(), reads)
    await button(en.saveDraft).click()
    await page.waitForFunction(() => window.calls.some((c) => c.input?.changes?.models))
    const saved = await page.evaluate(() => window.calls.find((c) => c.input?.changes?.models).input.changes.models)
    assert.deepEqual(saved, {
        primary: { model: 'vendor/chat-2', copilotId: 'east', modelType: 'llm', options: { temperature: 0.7 } },
        allowed: [{ model: 'demo', copilotId: '92345678-east', modelType: 'llm' }]
    })
    await frame.getByText('Draft saved.', { exact: false }).waitFor()
    await nav(en['section.subagents'])
    await button(en.addSubagent).click()
    const subagentModel = button(en.model)
    await subagentModel.getByText(en.inheritPrimary).waitFor()
    await subagentModel.click()
    await modelItems.filter({ hasText: 'Chat Two' }).click()
    await subagentModel.getByText('Chat Two').waitFor()
    await subagentModel.click()
    await modelItems.filter({ hasText: en.inheritPrimary }).click()
    await subagentModel.getByText(en.inheritPrimary).waitFor()
    await button(en.cancelEditing).click()
    await nav(en['section.speech'])
    await button(en.speechModel).click()
    await modelItems.filter({ hasText: 'Speak' }).click()
    await button(en.speechModel).getByText('Speak').waitFor()
    await button(en.transcriptionModel).click()
    await frame.getByText(en.noAvailableModels).waitFor()
    await modelSearch.press('Escape')
    await button(en.realtimeModel).click()
    await modelItems.filter({ hasText: 'Voice B' }).click()
    await frame.getByRole('combobox', { name: en.voice, exact: true }).getByText('Coral').waitFor()
    await button(en.discard).click()
    await button(en.confirm).click()
    await button(en.realtimeModel).getByText('Voice A').waitFor()
    await nav('Memory & context')
    await frame.getByText(en.toSummarize.replace('{number}', '10'), { exact: true }).waitFor()
    await frame.getByLabel(en.retainedMessages).fill('60')
    await frame.getByText(en.toSummarize.replace('{number}', '40'), { exact: true }).waitFor()
    await nav('Appearance')
    const styles = frame.getByRole('radiogroup', { name: en.messages })
    const style = (name) => styles.getByRole('radio', { name, exact: true })
    assert.equal(await style(en.inherit).isChecked(), true)
    await style(en.inherit).focus()
    await page.keyboard.down('ArrowRight')
    try {
        await styles.getByRole('radio', { name: en.transcript, checked: true }).waitFor()
    } finally {
        await page.keyboard.up('ArrowRight')
    }
    await styles.getByText(en['messageHint.bubbles']).click()
    assert.equal(await style(en.bubbles).isChecked(), true)
    const defaultView = frame.getByRole('combobox', { name: en.defaultView })
    await defaultView.click()
    const option = (name) => frame.getByRole('option', { name, exact: true })
    const glyph = (item, name) => item.locator('svg[data-icon-provider="hugeicons"][data-icon-name="' + name + '"]')
    await glyph(option(en.automatic), 'WandSparkles').waitFor()
    await glyph(option('Inbox'), 'Inbox').waitFor()
    await glyph(option('Colored'), 'PanelRight').waitFor()
    await glyph(option('Plain'), 'PanelRight').waitFor()
    await glyph(option('Review'), 'GitPullRequest').waitFor()
    await assertHugeicons('Default view options')
    await option('Review').click()
    await glyph(defaultView, 'GitPullRequest').waitFor()
    const overlay = frame.getByLabel(en.layoutOverlay, { exact: true })
    await overlay.click()
    const preview = await overlay.evaluate((el) => {
        const chat = el.querySelector('[data-preview="chat"]')
        const workbench = el.querySelector('[data-preview="workbench"]')
        const chatBox = chat.getBoundingClientRect()
        const panelBox = workbench.getBoundingClientRect()
        return {
            floating: getComputedStyle(chat).position,
            background: getComputedStyle(workbench).position,
            inside:
                chatBox.left > panelBox.left &&
                chatBox.right < panelBox.right &&
                chatBox.top > panelBox.top &&
                chatBox.bottom < panelBox.bottom
        }
    })
    assert.deepEqual(preview, { floating: 'absolute', background: 'static', inside: true })
    await button('Save draft').click()
    await page.waitForFunction(() =>
        window.calls.some(
            (c) =>
                c.input?.changes?.workbench?.initialLayout === 'overlay-dialog' &&
                c.input.changes.workbench.messagePresentation === 'bubbles' &&
                c.input.changes.workbench.defaultViewKey === 'code_review.provider__code_review.workspace'
        )
    )
    await style(en.inherit).click()
    await defaultView.click()
    await option(en.automatic).click()
    await button('Save draft').click()
    await page.waitForFunction(() =>
        window.calls.some(
            (c) =>
                c.input?.changes?.workbench?.messagePresentation === null &&
                c.input.changes.workbench.defaultViewKey === null
        )
    )
    await nav('Skills')
    await button('Add').click()
    await button('Research').click()
    await button('Save to draft').click()
    await page.waitForFunction(() => window.calls.some((c) => c.input?.graph?.options?.skills?.[0] === 'one'))
    await nav('Personalization')
    await frame.getByLabel('SOUL.md').fill('Personal')
    await frame.getByText(en.characterCount.replace('{number}', '8'), { exact: true }).waitFor()
    await button('Save preferences').click()
    await page.waitForFunction(() =>
        window.calls.some((c) => c.actionKey === 'preferences' && c.input.soul === 'Personal')
    )
    await nav('Triggers & connections')
    await button('Connect via QR').click()
    await frame.getByRole('img', { name: 'Authorization QR code' }).waitFor()
    await page.waitForFunction(() => window.calls.some((c) => c.input?.operation === 'complete'))
    await nav('General')
    await page.evaluate(() => {
        window.conflict = true
    })
    await title.fill('Conflicting edit')
    await button('Save draft').click()
    await frame.getByText('The draft changed.', { exact: false }).waitFor()
    await button('Discard').click()
    await button('Confirm').click()
    assert.equal(await title.inputValue(), 'New name')
    await page.setViewportSize({ width: 360, height: 740 })
    await page.evaluate(() =>
        window.send({
            type: 'init',
            locale: 'zh-Hans',
            theme: { mode: 'dark' },
            initialQuery: { selectionId: 'assistant', parameters: { section: 'workbench' } }
        })
    )
    await frame.getByRole('heading', { name: '外观', level: 2 }).waitFor()
    assert.equal(await frame.locator('body').evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    await frame.getByRole('combobox', { name: '栏目' }).click()
    await frame.getByRole('option', { name: '文件上传' }).click()
    await frame.getByRole('heading', { name: '文件上传', level: 2 }).waitFor()
    await frame.getByRole('combobox', { name: '栏目' }).click()
    await frame.getByRole('option', { name: '外观' }).click()
    await frame.getByRole('heading', { name: '外观', level: 2 }).waitFor()
    await button(zh.publish).waitFor()
    await frame.getByRole('radiogroup', { name: zh.messages }).getByRole('radio', { name: zh.bubbles }).waitFor()
    if (process.argv[2]) await page.screenshot({ path: process.argv[2] })
    await frame.getByRole('combobox', { name: zh.section, exact: true }).click()
    await frame.getByRole('option', { name: zh['section.models'], exact: true }).click()
    await button(zh.primaryModel).click()
    const narrowSearch = frame.getByPlaceholder(zh.searchModels)
    await narrowSearch.waitFor()
    await assertHugeicons('Narrow model picker')
    await frame.locator('[data-slot=popover-content]').evaluate((el) => {
        const bounds = el.getBoundingClientRect()
        if (
            bounds.left < 0 ||
            bounds.right > innerWidth ||
            bounds.top < 0 ||
            bounds.bottom > innerHeight ||
            el.scrollWidth > el.clientWidth
        )
            throw Error('Model picker overflow')
    })
    await narrowSearch.press('Escape')
    await button(zh.primaryModel).waitFor()
    assert.equal(await page.evaluate(() => window.calls.filter((c) => c.actionKey === 'publish').length), 1)
    assert.deepEqual(errors, [])
    console.log(
        'PASS built iframe · 15 sections · models · save/publish · closing · skills · preferences · QR · conflicts · narrow dark view'
    )
} catch (e) {
    console.error(e)
    if (!page.isClosed())
        console.error(
            (
                await page
                    .frameLocator('iframe')
                    .locator('body')
                    .innerText()
                    .catch(() => '')
            ).slice(0, 500)
        )
    throw e
} finally {
    await browser.close()
}
