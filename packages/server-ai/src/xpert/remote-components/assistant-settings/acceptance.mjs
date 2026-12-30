import { testManagement, testSharing } from './management-acceptance.mjs'
import { testModelSelection } from './model-acceptance.mjs'
import { testCreation } from './creation-acceptance.mjs'
import { testCapabilityNotice } from './capability-notice-acceptance.mjs'
import { templateResources, testTemplateSetup } from './template-acceptance.mjs'
// Render the built iframe with a deterministic parent. This fixture has no platform credentials or network access.
import { testWorkflows } from './workflow-acceptance.mjs'
import { bindGraph, testGraph, testCompactGraph } from './orchestration-acceptance.mjs'
import { chromium } from 'playwright'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'
import assert from 'node:assert/strict'
import { capabilityOptions, identityResources, testCapabilityIcons, testProviderIcons } from './identity-acceptance.mjs'
import { sampleProvider, testSchemaForm } from './schema-acceptance.mjs'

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
    await bindGraph(page)
    await page.setContent(
        '<style>* {margin:0;border:0} iframe {width:100%;height:100vh}</style><iframe sandbox="allow-scripts"></iframe>'
    )
    const fixtures = { sampleProvider, identityResources, capabilityOptions, templateResources }
    await page.evaluate((data) => {
        Object.assign(window, data)
    }, fixtures)
    await page.evaluate((html) => {
        const frame = document.querySelector('iframe')
        const general = {
            title: 'Assistant',
            description: '',
            avatar: { emoji: { id: 'blossom', unified: '1f33c' } },
            tags: []
        }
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
            memory: {
                enabled: false,
                summary: { enabled: false, maxMessages: 100, retainMessages: 90, prompt: '' }
            },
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
            skills: [
                { id: 'one', name: 'Research' },
                { id: 'two', name: 'Analysis' },
                { id: 'three', name: 'Translation' }
            ],
            attached: [],
            experts: [{ id: 'external', title: 'Analyst' }],
            providers: [
                {
                    name: 'skills',
                    label: 'Skills',
                    skills: true,
                    schema: {
                        properties: {
                            defaults: {
                                type: 'array',
                                title: 'Default skills',
                                'x-ui': { component: 'skills-select' }
                            },
                            prompt: { type: 'string', title: 'System prompt', 'x-ui': { component: 'textarea' } },
                            discovery: {
                                type: 'object',
                                properties: { enabled: { type: 'boolean', title: 'Auto discovery' } }
                            }
                        }
                    }
                },
                {
                    name: 'context',
                    label: 'Context',
                    description: { en_US: 'Summarize message history' },
                    skills: false,
                    schema: { properties: { size: { type: 'number' } } }
                },
                window.sampleProvider,
                { name: 'retry', label: 'Retry', skills: false }
            ]
        }
        const resources = {
            ...window.templateResources,
            settings: {
                values,
                id: 'assistant',
                name: 'analyst',
                workspaceDataScope: 'user',
                revision: '1',
                hasDraft: false,
                pending: false,
                bound: true,
                canConnect: true,
                archived: false
            },
            tags: [{ id: 'example', name: 'Work' }],
            models: [
                {
                    ...primary,
                    defaultRoles: ['primary'],
                    label: 'Demo Plus',
                    display: {
                        provider: {
                            id: 'demo',
                            label: 'Demo provider',
                            iconUrl: 'https://example.test/demo-icon.svg'
                        },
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
                        provider: {
                            id: 'demo',
                            label: 'Demo provider',
                            iconUrl: 'https://example.test/demo-icon.svg'
                        },
                        connectionName: 'Backup'
                    }
                },
                {
                    model: 'vendor/chat-2',
                    copilotId: 'east',
                    modelType: 'llm',
                    label: 'Chat Two',
                    display: {
                        provider: {
                            id: 'example',
                            label: 'Example AI',
                            iconUrl: 'https://example.test/missing.svg'
                        },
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
                options: window.capabilityOptions,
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
            ...window.identityResources,
            statistics: { conversations: 10, tasks: 3, series: [{ date: new Date().toISOString(), count: 5 }] },
            personalization: { bindingId: 'b', soul: '', profile: '' },
            middleware: graph,
            skills: graph,
            subagents: graph,
            externalExperts: graph
        }
        const base = {
            protocolVersion: 1,
            instanceId: 'test',
            channel: 'xpertai.remote_component',
            scopeRevision: 1
        }
        const send = (msg) => frame.contentWindow.postMessage({ ...base, ...msg }, '*')
        window.calls = []
        window.send = send
        window.addEventListener('message', async ({ data: m }) => {
            if (m.channel !== base.channel) return
            window.calls.push(m)
            if (m.type === 'ready')
                return send({
                    type: 'init',
                    locale: 'en',
                    initialQuery: { selectionId: 'assistant', parameters: { section: 'general' } }
                })
            if (!m.requestId || m.type === 'closePrepared') return
            const reply = (data) => send({ type: 'result', requestId: m.requestId, data })
            if (m.type === 'executeAction' && m.actionKey === 'saveSharing') {
                if (window.sharingDenied === 'save')
                    return reply({ success: false, failure: { kind: 'business', code: 'forbidden' } })
                window.delta = m.input
                return reply({ success: true, data: { saved: true } })
            }
            if (m.type === 'requestData' && ['sharing', 'sharingCandidates'].includes(m.query.parameters.resource)) {
                const data = m.query.parameters
                const present = (item) => reply({ item })
                const member = { id: 'new', firstName: 'Alex' }
                const team = { id: 'group', name: 'Design' }
                if (window.sharingDenied === (data.resource === 'sharing' ? 'load' : 'candidates'))
                    return present({ success: false, code: 'forbidden' })
                if (window.sharingOffline) return present({ success: false, code: 'navigation_failed' })
                if (data.resource === 'sharingCandidates') {
                    if (data.search === 'stale') return present({ success: false, code: 'stale_context' })
                    if (data.search === 'pages') {
                        if (data.groups) return present({ items: [], total: 0 })
                        return present({
                            items: [data.skip ? { id: 'second', firstName: 'Taylor' } : member],
                            total: 2
                        })
                    }
                    return present({ items: [data.groups ? team : member], total: 1 })
                }
                return present({
                    capabilities: { canManageAccess: !window.readOnly, canUseGroups: !window.readOnly },
                    organization: { name: 'Organization' },
                    inherited: {
                        creator: { id: 'creator', firstName: 'Owner' },
                        workspace: { name: 'Shared space', memberCount: 3, organizationShared: true }
                    },
                    users: window.delta ? [member] : [{ id: 'old', firstName: 'Sam' }],
                    groups: window.delta && !window.readOnly ? [team] : [],
                    groupRevision: 'revision'
                })
            }
            if (m.type === 'requestData') {
                const { resource, modelType } = m.query.parameters
                if (resource === 'revision') return reply({ item: { revision: resources.settings.revision } })
                if (resource === 'orchestration')
                    return window.readCanvas(resources.settings.revision).then((item) => reply({ item }))
                if (resource === 'models' && modelType !== 'llm')
                    return reply({
                        item: modelType === 'tts' ? [{ modelType, model: 'Speak', copilotId: 'speaker' }] : []
                    })
                if (resource === 'management')
                    return reply({
                        item: {
                            data: {
                                name: 'sample',
                                title: 'Sample',
                                slug: 'sample',
                                revision: 'saved',
                                published: !window.unpublished,
                                archived: false,
                                enabled: true,
                                public: false,
                                dingtalk: { enabled: false, integrationId: null },
                                bindings: [{ id: 'd', label: 'Company' }],
                                canManageKeys: !window.noKeyAccess
                            },
                            webUrl: 'https://example.org',
                            apiUrl: 'https://api.example.org/api/ai/'
                        }
                    })
                const item = resources[resource]
                if (!item) throw Error('Unexpected resource')
                if (resource === 'capabilities' && window.holdCheck) return window.holdCheck(reply, item)
                return reply({ item })
            }
            if (m.type === 'executeFileAction') return reply({ success: true, data: { url: '/avatar.png' } })
            if (m.type === 'invokeClientCommand' && m.commandKey === 'workbench.host.action') {
                const payload = m.payload.input ?? { op: 'copy', text: m.payload.clipboard }
                if (payload.op === 'keys') return reply({ keys: [{ id: 'first', suffix: '1234', expired: false }] })
                window.mutations ??= []
                window.mutations.push(payload)
                return reply({ saved: true })
            }
            if (m.type === 'invokeClientCommand' && m.commandKey === 'assistant_settings_target') {
                if (m.payload.receipt) {
                    const waiting = window.calls.filter((c) => c.payload?.receipt).length === 1
                    return reply({
                        status: waiting ? 'running' : 'succeeded',
                        stage: waiting ? 'import' : 'completed',
                        retryable: false,
                        assistantId: waiting ? null : m.payload.receipt
                    })
                }
                const { id, resource } = m.payload
                if (resource === 'settings') return reply({ item: { ...resources.settings, id } })
                if (resource === 'orchestration')
                    return window.readCanvas(resources.settings.revision).then((item) => reply({ item }))
                return reply({ item: resources[resource] })
            }
            if (m.type === 'invokeClientCommand') return reply({ success: true })
            if (m.type !== 'executeAction') throw Error(m.type)
            const { actionKey: key, input } = m
            if (key === 'tools')
                return reply({
                    success: true,
                    data: {
                        tools: [
                            { name: 'summarize', title: 'Summarize' },
                            { name: 'read', title: 'Read' }
                        ],
                        variables: ['historyItems']
                    }
                })
            if (key === 'save') {
                if (window.conflict) return reply({ success: false, failure: { code: 'conflict' } })
                if (input.graph?.kind === 'orchestration') await window.writeCanvas(input.graph)
                if (input.graph?.kind === 'subagent') {
                    const { key, value } = input.graph
                    if (key)
                        Object.assign(
                            graph.agents.find((agent) => agent.key === key),
                            value
                        )
                    else
                        graph.agents.push({
                            ...value,
                            primary: false,
                            key: 'child',
                            middlewares: [],
                            avatar: { url: 'https://example.test/demo-icon.svg' }
                        })
                }
                if (input.graph?.kind === 'middleware') {
                    const { agentKey, key, provider, ...fields } = input.graph
                    const list = graph.agents.find((a) => a.key === agentKey).middlewares
                    if (key)
                        Object.assign(
                            list.find((m) => m.key === key),
                            fields
                        )
                    else list.push({ ...fields, key: provider + '-' + agentKey, provider })
                }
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
        if (name === en['section.capabilities']) await testCapabilityIcons(frame, en)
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
            'Layers',
            'Paperclip',
            'Mic',
            'Database',
            'Zap',
            'Users',
            'Hierarchy',
            'Network',
            'Lightbulb',
            'Puzzle',
            'Bot',
            'MessageSquareShare',
            'Globe',
            'Server',
            'Sparkles',
            'ChartHistogram',
            'FileCode2'
        ].map((name) => ['hugeicons', name, '1.5'])
    )
    const sharing = JSON.parse(read(join(here, '../../../shared/remote-components/sharing-locales/en.json')))
    await testSharing({ page, frame, nav, button, en, sharing })
    await testManagement({ page, frame, nav, button, en })
    await testTemplateSetup({ page, frame, nav, button, en })
    await testGraph({ frame, button, en, page })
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
    const modelSearch = frame.getByPlaceholder(en.searchModels)
    const modelItems = frame.locator('[data-slot="command-item"]')
    const brandIcon = '[data-slot="avatar-image"][src="https://example.test/demo-icon.svg"]'
    await testModelSelection({ page, frame, en, button, modelSearch, modelItems, brandIcon, assertHugeicons })
    await nav(en['section.subagents'])
    await button(en.addSubagent).click()
    const editor = frame.locator('[data-slot="dialog-content"]')
    const agentName = editor.getByRole('textbox', { name: en.name, exact: true })
    const saveAgent = editor.getByRole('button', { name: en.saveToDraft })
    await frame.getByRole('dialog', { name: en.addSubagent, exact: true }).waitFor()
    await editor.locator('input:focus').waitFor()
    assert.equal(await saveAgent.isDisabled(), true)
    await agentName.fill('   ')
    assert.equal(await saveAgent.isDisabled(), true)
    await agentName.fill('Researcher')
    await editor.getByLabel(en.instructions).fill('Check sources')
    await editor.getByRole('switch', { name: en.independentContext }).click()
    await assertHugeicons('Subagent dialog')
    const subagentModel = editor.getByRole('button', { name: en.model, exact: true })
    await subagentModel.click()
    await modelSearch.press('Escape')
    await editor.waitFor()
    await subagentModel.getByText(en.inheritPrimary).waitFor()
    await subagentModel.click()
    await modelItems.filter({ hasText: 'Chat Two' }).click()
    await subagentModel.getByText('Chat Two').waitFor()
    await subagentModel.click()
    await modelItems.filter({ hasText: en.inheritPrimary }).click()
    await subagentModel.getByText(en.inheritPrimary).waitFor()
    await page.keyboard.press('Escape')
    const discardAgent = frame.getByRole('alertdialog')
    await discardAgent.getByRole('button', { name: en.keepEditing }).click()
    assert.equal(await agentName.inputValue(), 'Researcher')
    await page.evaluate(() => {
        window.conflict = true
    })
    await saveAgent.click()
    await editor.getByText(en.draftConflict).waitFor()
    assert.equal(await agentName.inputValue(), 'Researcher')
    await page.evaluate(() => {
        window.conflict = false
    })
    await saveAgent.click()
    const editAgent = button(en.edit + ' · Researcher')
    await editAgent.click()
    await frame.getByRole('dialog', { name: en.editSubagent, exact: true }).waitFor()
    assert.equal(await agentName.inputValue(), 'Researcher')
    assert.equal(await editor.getByLabel(en.instructions).inputValue(), 'Check sources')
    assert.equal(await editor.getByRole('switch', { name: en.independentContext }).isChecked(), true)
    const parent = editor.getByRole('combobox', { name: en.parent })
    await parent.getByText('🌼').waitFor()
    await parent.click()
    await frame.getByRole('option', { name: 'Main', exact: true }).getByText('🌼').waitFor()
    assert.equal(await frame.getByRole('option').count(), 1)
    await page.keyboard.press('Escape')
    await agentName.fill('Discard this')
    await editor.getByRole('button', { name: en.close }).click()
    await discardAgent.getByRole('button', { name: en.discard }).click()
    await editAgent.click()
    assert.equal(await agentName.inputValue(), 'Researcher')
    await agentName.fill('Analyst')
    await agentName.press('Control+s')
    await button(en.edit + ' · Analyst').waitFor()
    const savedAgents = await page.evaluate(() =>
        window.calls.filter((c) => c.input?.graph?.kind === 'subagent').map((c) => c.input.graph)
    )
    assert.equal(savedAgents.length, 3)
    assert.equal(savedAgents[1].key, undefined)
    assert.deepEqual(savedAgents[2], {
        kind: 'subagent',
        key: 'child',
        value: {
            title: 'Analyst',
            parentKey: 'main',
            description: '',
            prompt: 'Check sources',
            required: true,
            disableMessageHistory: true,
            copilotModel: null
        }
    })
    await button(en.addSubagent).click()
    assert.equal(await agentName.inputValue(), '')
    await editor.getByRole('button', { name: en.cancel, exact: true }).click()
    await editor.waitFor({ state: 'hidden' })
    await frame.locator('button[data-slot="dialog-trigger"]:focus').waitFor()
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
    await testCapabilityNotice({ page, frame, nav, button, en })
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
    const editButton = (name) => editor.getByRole('button', { name, exact: true })
    const savedNodes = () =>
        page.evaluate(() => window.calls.filter((c) => c.input?.graph?.kind === 'middleware').map((c) => c.input.graph))
    await nav(en['section.skills'])
    const caller = frame.getByRole('combobox', { name: en.callingAgent })
    await caller.getByText('🌼').waitFor()
    await caller.click()
    const analyst = frame.getByRole('option', { name: 'Analyst', exact: true })
    await analyst.locator(brandIcon).waitFor()
    await analyst.click()
    await caller.locator(brandIcon).waitFor()
    await button(en.addSkills).click()
    await frame.getByRole('dialog', { name: en.addSkills }).waitFor()
    const findSkills = editor.getByPlaceholder(en.searchSkills)
    await findSkills.fill('ReSearch')
    await editButton('Research').click()
    await findSkills.fill('no-such-skill')
    await editor.getByText(en.noMatches).waitFor()
    await findSkills.fill('analysis')
    await editButton('Analysis').click()
    await findSkills.clear()
    await editButton(en.selectedOnly).click()
    assert.equal(await editButton('Translation').count(), 0)
    await editor.getByText(en.selectedCount.replace('{number}', '2')).waitFor()
    await editButton(en.advancedSettings).click()
    await editor.getByLabel('System prompt').fill('Read files first')
    await editor.getByRole('switch', { name: 'Auto discovery' }).click()
    await editButton(en.advancedSettings).click()
    await assertHugeicons('Skills dialog')
    await editButton(en.cancel).click()
    await discardAgent.getByRole('button', { name: en.keepEditing }).click()
    assert.deepEqual(await savedNodes(), [])
    await editButton(en.saveToDraft).click()
    await editor.waitFor({ state: 'hidden' })
    await frame.getByRole('combobox', { name: en.callingAgent }).getByText('Analyst').waitFor()
    const manageSkills = button(en.manageSkills + ' · Skills')
    await manageSkills.waitFor()
    assert.equal(await button(en.addSkills).count(), 0)
    const [selection] = await savedNodes()
    assert.equal(selection.agentKey, 'child')
    assert.equal(selection.provider, 'skills')
    assert.deepEqual(selection.options, {
        defaults: ['one', 'two'],
        prompt: 'Read files first',
        discovery: { enabled: true }
    })
    await manageSkills.click()
    assert.equal(await editButton('Analysis').getAttribute('aria-pressed'), 'true')
    assert.equal(await editButton(en.saveToDraft).isDisabled(), true)
    await editButton('Analysis').click()
    await editButton(en.saveToDraft).click()
    await editor.waitFor({ state: 'hidden' })
    const [, updatedSkills] = await savedNodes()
    assert.equal(updatedSkills.key, 'skills-child')
    assert.deepEqual(updatedSkills.options, { ...selection.options, defaults: ['one'] })

    await nav(en['section.middleware'])
    await button(en.addMiddleware).click()
    const findMiddleware = editor.getByPlaceholder(en.searchMiddleware)
    await findMiddleware.waitFor()
    assert.equal(await editButton('Skills').count(), 0)
    await findMiddleware.fill('unknown')
    await editor.getByText(en.noMatches).waitFor()
    await findMiddleware.fill('history')
    assert.equal(await editButton('Retry').count(), 0)
    await assertHugeicons('Middleware picker')
    await editButton('Context').click()
    const fieldName = editor.getByRole('textbox', { name: en.name, exact: true })
    await fieldName.fill('   ')
    assert.equal(await editButton(en.saveToDraft).isDisabled(), true)
    await editButton(en.back).click()
    await discardAgent.getByRole('button', { name: en.discard }).click()
    await editor.locator('input:focus').waitFor()
    assert.equal(await findMiddleware.inputValue(), 'history')
    await editButton(en.cancel).click()
    await button(en.addMiddleware).click()
    assert.equal(await findMiddleware.inputValue(), '')
    await editButton('Context').click()
    assert.equal(await fieldName.inputValue(), 'Context')
    await fieldName.fill('Recent messages')
    await editor.getByRole('spinbutton', { name: 'size' }).fill('12')
    await editor.getByRole('switch', { name: en.required }).click()
    await editButton(en.loadTools).click()
    await editor.getByText('historyItems').waitFor()
    await editButton('Summarize').click()
    await assertHugeicons('Middleware form')
    await page.evaluate(() => {
        window.conflict = true
    })
    await editButton(en.saveToDraft).click()
    await editor.getByText(en.draftConflict).waitFor()
    assert.equal(await fieldName.inputValue(), 'Recent messages')
    await page.evaluate(() => {
        window.conflict = false
    })
    await fieldName.press('Control+s')
    const editNode = button(en.editMiddleware + ' · Recent messages')
    await editNode.click()
    await frame.getByRole('dialog', { name: en.editMiddleware }).waitFor()
    assert.equal(await editButton(en.back).count(), 0)
    assert.equal(await editor.getByRole('spinbutton', { name: 'size' }).inputValue(), '12')
    await fieldName.fill('Discarded name')
    await page.keyboard.press('Escape')
    await discardAgent.getByRole('button', { name: en.discard }).click()
    await editNode.waitFor()
    const nodes = await savedNodes()
    assert.equal(nodes.length, 4)
    assert.deepEqual(nodes.at(-1), {
        kind: 'middleware',
        agentKey: 'main',
        key: undefined,
        provider: 'context',
        title: 'Recent messages',
        required: false,
        options: { size: 12 },
        tools: { summarize: false, read: true }
    })
    await editNode.click()
    await editor.getByRole('spinbutton', { name: 'size' }).fill('24')
    await editButton(en.saveToDraft).click()
    await editor.waitFor({ state: 'hidden' })
    const editedNode = (await savedNodes()).at(-1)
    assert.deepEqual(editedNode, { ...nodes.at(-1), key: 'context-main', options: { size: 24 } })
    await testSchemaForm({ frame, editor, button, editButton, en, savedNodes, assertHugeicons })
    await nav('Personalization')
    await frame.getByLabel('SOUL.md').fill('Personal')
    await frame.getByText(en.characterCount.replace('{number}', '8'), { exact: true }).waitFor()
    await button('Save preferences').click()
    await page.waitForFunction(() =>
        window.calls.some((c) => c.actionKey === 'preferences' && c.input.soul === 'Personal')
    )
    await nav('Triggers & connections')
    await testProviderIcons({ frame, button, en })
    await button('Connect via QR').click()
    await frame.getByRole('heading', { name: /QR/ }).locator(brandIcon).waitFor()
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
    await testCompactGraph({ frame, button, zh, page })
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
    await frame.getByRole('combobox', { name: zh.section, exact: true }).click()
    await frame.getByRole('option', { name: zh['section.subagents'], exact: true }).click()
    await button(zh.addSubagent).click()
    await editor.getByRole('button', { name: zh.model }).waitFor()
    await editor.getByLabel(zh.instructions).fill('测试'.repeat(300))
    assert.equal(
        await editor.evaluate((el) => {
            const box = el.getBoundingClientRect()
            const body = el.querySelector('[data-slot=dialog-body]')
            const footer = el.querySelector('[data-slot=dialog-footer]').getBoundingClientRect()
            return (
                box.left >= 0 &&
                box.right <= innerWidth &&
                box.top >= 0 &&
                footer.bottom <= innerHeight &&
                body.scrollWidth <= body.clientWidth &&
                body.scrollHeight > body.clientHeight
            )
        }),
        true
    )
    await editor.getByRole('button', { name: zh.cancel, exact: true }).click()
    await discardAgent.getByRole('button', { name: zh.discard }).click()
    await editor.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 360, height: 600 })
    for (const [section, add] of [
        [zh['section.skills'], zh.addSkills],
        [zh['section.middleware'], zh.addMiddleware]
    ]) {
        await frame.getByRole('combobox', { name: zh.section, exact: true }).click()
        await frame.getByRole('option', { name: section, exact: true }).click()
        await button(add).click()
        if (add === zh.addSkills) await editButton(zh.advancedSettings).click()
        else await editButton('Context').click()
        await editButton(zh.saveToDraft).waitFor()
        await assertHugeicons(section)
        assert.ok(
            await editor.evaluate((el) => {
                const body = el.querySelector('[data-slot=dialog-body]')
                const box = el.getBoundingClientRect()
                return (
                    box.left >= 0 &&
                    box.right <= innerWidth &&
                    box.top >= 0 &&
                    box.bottom <= innerHeight &&
                    body.scrollWidth <= body.clientWidth
                )
            })
        )
        await editButton(zh.cancel).click()
        await editor.waitFor({ state: 'hidden' })
    }
    assert.equal(await page.evaluate(() => window.calls.filter((c) => c.actionKey === 'publish').length), 1)
    await testWorkflows({ frame, page, zh, button })
    await testCreation({ page, frame, button, zh })
    assert.deepEqual(errors, [])
    console.log(
        'PASS built iframe · sharing, inherited access and read-only grants · template setup · full canvas, floating panels, theme density & radii, gestures, graph round trips, advanced settings, Swarm, six workflow node types, branch wiring & mixed draft persistence · subagent, skill & middleware dialogs · agent avatars · provider icons · schema form · models · save/publish · closing · preferences · QR · conflicts · narrow dark view'
    )
} catch (e) {
    if (process.env.SETTINGS_SCREENSHOTS)
        await page.screenshot({ path: process.env.SETTINGS_SCREENSHOTS + '/failure.png' })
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
