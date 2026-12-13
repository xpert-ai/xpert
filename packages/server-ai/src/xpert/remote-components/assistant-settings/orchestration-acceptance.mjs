// Exercise the actual private projection and mutations over an isolated in-memory mixed draft.
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
require('ts-node').register({ transpileOnly: true, project: require.resolve('../../../../tsconfig.json') })
const { projectOrchestration } = require('../../assistant-settings/orchestration/graph-projection')
const { saveMiddleware } = require('../../assistant-settings/settings-middleware.utils')
const { SKILLS_MIDDLEWARE_NAME } = require('@xpert-ai/contracts')

async function capture(page, name) {
    if (process.env.SETTINGS_SCREENSHOTS)
        await page.screenshot({ path: process.env.SETTINGS_SCREENSHOTS + '/' + name + '.png', animations: 'disabled' })
}
export async function bindGraph(page) {
    const nodes = ['Coordinator', 'Research', 'Review', 'Report'].map((title, i) => ({
        type: 'agent',
        key: 'a' + i,
        entity: { key: 'a' + i, title, description: '', prompt: '' },
        position: [
            { x: 190, y: 0 },
            { x: 0, y: 192 },
            { x: 380, y: 192 },
            { x: 380, y: 382 }
        ][i]
    }))
    const connections = [
        [0, 1],
        [0, 2],
        [1, 2],
        [2, 3]
    ].map(([s, d]) => ({
        key: 'a' + s + '/a' + d,
        from: 'a' + s,
        to: 'a' + d,
        type: s === 1 ? 'edge' : 'agent',
        required: true
    }))
    let draft = saveMiddleware(
        {
            team: {
                agent: nodes[0].entity,
                agentConfig: { stateVariables: [{ name: 'summary', type: 'string', default: 'do-not-project' }] },
                copilotModel: { model: 'demo', copilotId: 'cp', modelType: 'llm' }
            },
            nodes,
            connections
        },
        'a1',
        'hidden',
        { provider: SKILLS_MIDDLEWARE_NAME, title: 'Private middleware', options: { skills: ['one', 'two'] } }
    )
    const { applyOrchestration } = require('../../assistant-settings/orchestration/operations')
    const { graphChange } = require('../../assistant-settings/settings.schema')
    const hidden = structuredClone(draft.nodes.find((n) => n.key === 'hidden'))
    await page.exposeFunction('writeCanvas', (patch) => {
        const input = graphChange.parse(patch)
        draft = applyOrchestration(draft, input.operations)
        assert.deepEqual(
            draft.nodes.find((n) => n.key === 'hidden'),
            hidden
        )
        assert.ok(draft.connections.some((c) => c.to === 'hidden'))
    })
    await page.exposeFunction('readCanvas', (revision) => projectOrchestration(draft, revision))
}

async function assertFullCanvas(frame) {
    const viewport = frame.locator('[data-orchestration] .react-flow')
    assert.ok(
        await viewport.evaluate((el) => {
            const { x, y, width, height } = el.getBoundingClientRect()
            return x === 0 && y === 0 && width === window.innerWidth && height === window.innerHeight
        })
    )
    return frame.locator('.react-flow__viewport').evaluate((el) => el.style.transform)
}

async function checkPanel(frame, title) {
    const panel = frame.getByRole('region', { name: title, exact: true })
    await panel.waitFor()
    assert.ok(
        await panel.evaluate((el) => {
            const b = el.getBoundingClientRect()
            return (
                el.dataset.slot === 'card' &&
                getComputedStyle(el).position === 'absolute' &&
                b.x > 0 &&
                b.right < innerWidth &&
                b.top > 0 &&
                b.bottom < innerHeight &&
                el.scrollWidth <= el.clientWidth
            )
        })
    )
}

async function checkTooltips(page, frame, text) {
    const toolbar = frame.getByRole('toolbar')
    const tooltip = frame.getByRole('tooltip')
    for (const [key, hint = key] of [
        ['wf.add'],
        ['flow.connect'],
        ['flow.undo', 'flow.noUndo'],
        ['flow.redo', 'flow.noRedo'],
        ['flow.layout'],
        ['reload', 'flow.reloadHint'],
        ['flow.zoomOut'],
        ['flow.zoomIn'],
        ['flow.fit']
    ]) {
        const button = frame.getByRole('button', { name: text[key], exact: true })
        const box = await button.boundingBox()
        // Disabled buttons delegate pointer handling to the surrounding tooltip trigger.
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
        await tooltip.filter({ hasText: text[hint] }).waitFor()
    }
    await page.mouse.move(5, 5)
    await tooltip.first().waitFor({ state: 'hidden' })
    await toolbar.getByRole('button', { name: text['flow.connect'] }).focus()
    await tooltip.filter({ hasText: text['flow.connect'] }).waitFor()
    await page.keyboard.press('Escape')
    await tooltip.first().waitFor({ state: 'hidden' })
}

export async function testGraph({ frame, button, en, page }) {
    await button(en['section.subagents']).click()
    await frame
        .locator('[data-settings-body]')
        .getByRole('button', { name: en['section.orchestration'], exact: true })
        .click()
    await frame.locator('.react-flow__node').nth(3).waitFor()
    await frame.locator('.react-flow__edge').nth(3).waitFor({ state: 'attached' })
    assert.equal(await frame.locator('.react-flow__node').count(), 4)
    assert.equal(await frame.getByText('Private middleware').count(), 0)
    const transform = await assertFullCanvas(frame)
    const menu = frame.getByRole('navigation')
    assert.equal(await menu.count(), 0)
    await button(en['flow.expandMenu']).click()
    await menu.waitFor()
    assert.equal(await assertFullCanvas(frame), transform)
    await capture(page, 'menu')
    await button(en['flow.collapseMenu']).click()
    await menu.waitFor({ state: 'hidden' })
    assert.equal(await assertFullCanvas(frame), transform)
    await button(en['flow.expandMenu']).click()
    await frame.getByPlaceholder(en.findSetting).focus()
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
    const node = (key) => frame.locator('.react-flow__node[data-id="' + key + '"]')
    await capture(page, 'canvas')
    await checkTooltips(page, frame, en)
    await testGestures({ frame, page, node, button, en })
    const beforePanel = await assertFullCanvas(frame)
    await node('a1').click()
    await checkPanel(frame, en['flow.details'])
    assert.equal(await assertFullCanvas(frame), beforePanel)
    await button(en['flow.delete']).waitFor()
    assert.ok(await button(en['flow.delete']).isDisabled())
    await capture(page, 'properties')
    await button(en.close).click()
    await button(en['wf.add']).click()
    await button(en['wf.agent']).click()
    const dialog = frame.getByRole('dialog')
    await dialog.getByPlaceholder(en.subagentNamePlaceholder).fill('New analyst')
    await button(en['flow.apply']).click()
    await button(en.saveDraft).click()
    await frame.getByText('Draft saved.', { exact: false }).waitFor()
    await frame.locator('.react-flow__node').nth(4).waitFor()
    await frame.getByText('New analyst', { exact: true }).click()
    await button(en.edit).click()
    await dialog.getByPlaceholder(en.subagentNamePlaceholder).fill('Analyst 2')
    await button(en['flow.apply']).click()
    await button(en['flow.duplicate']).click()
    await button(en['flow.delete']).click()
    await frame.getByRole('alertdialog').getByRole('button', { name: en['flow.delete'] }).click()
    await button(en.saveDraft).click()
    await frame.locator('.react-flow__node').getByText('Analyst 2', { exact: true }).waitFor()
    const choose = async (label, name) => {
        await frame.getByRole('combobox', { name: label, exact: true }).click()
        await frame.getByRole('option', { name, exact: true }).click()
    }
    const edge = (id) => frame.locator('.react-flow__edge[data-id="' + id + '"]')
    const clickEdge = async (id) => {
        const position = await edge(id)
            .locator('.react-flow__edge-path')
            .evaluate((path) => {
                const point = path.getPointAtLength(path.getTotalLength() * 0.5).matrixTransform(path.getScreenCTM())
                return { x: point.x, y: point.y }
            })
        await page.mouse.click(position.x, position.y)
    }
    await edge('a2/a3').focus()
    await page.keyboard.press('Enter')
    await button(en['flow.disconnect']).waitFor()
    await page.keyboard.press('Escape')
    await button(en['flow.disconnect']).waitFor({ state: 'detached' })
    await clickEdge('a2/a3')
    await checkPanel(frame, en['flow.modify'])
    await capture(page, 'connection')
    await choose(en['flow.from'], 'Research')
    await frame.getByRole('switch', { name: new RegExp(en.alwaysAvailable) }).click()
    await button(en['flow.apply']).click()
    await button(en.saveDraft).click()
    await edge('a1/a3').waitFor({ state: 'attached' })
    await button(en['flow.connect']).click()
    await choose(en['flow.type'], en['flow.edge'])
    await choose(en['flow.from'], 'Review')
    await choose(en['flow.to'], 'Analyst 2')
    await button(en['flow.apply']).click()
    await button(en.saveDraft).click()
    const analyst = await frame.locator('.react-flow__node').filter({ hasText: 'Analyst 2' }).getAttribute('data-id')
    await edge('a2/' + analyst).waitFor({ state: 'attached' })
    await clickEdge('a2/' + analyst)
    await button(en['flow.disconnect']).click()
    await button(en.saveDraft).click()
    await frame.getByText(en.draftSaved, { exact: true }).waitFor()
    assert.equal(await edge('a2/' + analyst).count(), 0)
    await node('a3').dblclick()
    const tab = (key) => dialog.getByRole('tab', { name: en['flow.' + key], exact: true })
    await tab('inputs').click()
    await button(en['flow.parameters']).click()
    await dialog.getByRole('textbox', { name: en.name, exact: true }).fill('topic')
    await button(en['flow.templates']).click()
    await dialog.getByRole('textbox', { name: en['flow.content'] }).fill('Write a summary')
    await capture(page, 'inputs')
    await tab('run').click()
    for (const key of ['sensitive', 'mute', 'attachment', 'retry', 'fallback'])
        await dialog.getByRole('switch', { name: en['flow.' + key] }).click()
    assert.ok(await button(en['flow.apply']).isDisabled())
    await dialog.getByRole('switch', { name: en['flow.fallback'] }).click()
    await button(en['flow.apply']).click()
    await button(en.saveDraft).click()
    await node('a3').getByLabel(en['flow.sensitive']).waitFor()
    await node('a3').dblclick()
    await tab('inputs').click()
    assert.equal(await dialog.getByRole('textbox', { name: en['flow.content'] }).inputValue(), 'Write a summary')
    await button(en.cancel).click()
    await button(en.close).click()
    await button(en['flow.layout']).click()
    await button(en['flow.undo']).click()
    assert.equal(await button(en.saveDraft).count(), 0)
    await button(en['flow.redo']).click()
    await button(en['flow.undo']).click()
    await button(en['flow.fit']).click()
    await node('a1').click()
    await page.keyboard.press('Control+c')
    await page.keyboard.press('Control+v')
    await frame.locator('.react-flow__node').nth(5).waitFor()
    await page.keyboard.press('Control+z')
    await frame.locator('.react-flow__node').nth(5).waitFor({ state: 'detached' })
    await button(en['flow.connect']).click()
    await choose(en['flow.from'], 'Research')
    await choose(en['flow.to'], 'Coordinator')
    await button(en['flow.apply']).click()
    await frame.getByText(en['flow.swarmConfirm']).waitFor()
    await button(en.confirm).click()
    await button(en.saveDraft).click()
    await edge('a1/a0').waitFor({ state: 'attached' })
    await frame.getByText(en['flow.swarm'], { exact: true }).waitFor()
    await capture(page, 'swarm')
    await clickEdge('a1/a0')
    await button(en['flow.disconnect']).click()
    await frame.getByText(en['flow.swarmRemove']).waitFor()
    await button(en.confirm).click()
    await button(en.saveDraft).click()
    await frame.getByText(en.draftSaved, { exact: true }).waitFor()
    await edge('a1/a0').waitFor({ state: 'detached' })
    await button(en['flow.expandMenu']).click()
    await button(en['section.general']).click()
    await frame.locator('[data-settings-body]').waitFor()
    assert.equal(await frame.locator('[data-orchestration]').count(), 0)
    assert.ok(await frame.getByRole('navigation').isVisible())
    assert.equal(await frame.locator('main').evaluate((el) => getComputedStyle(el).display), 'grid')
}

async function testGestures({ frame, page, node, button, en }) {
    const center = async (target) => {
        const box = await target.boundingBox()
        assert.ok(box)
        return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }
    const drag = async (from, to) => {
        await page.mouse.move(from.x, from.y)
        await page.mouse.down()
        await page.mouse.move(to.x, to.y, { steps: 12 })
        await page.mouse.up()
    }
    const first = await node('a1').boundingBox()
    const last = await node('a2').boundingBox()
    await page.keyboard.down('Shift')
    await drag({ x: first.x - 12, y: first.y - 12 }, { x: last.x + last.width + 12, y: first.y + first.height + 12 })
    await page.keyboard.up('Shift')
    assert.equal(await frame.locator('.react-flow__node.selected').count(), 2)
    const selection = await center(frame.locator('.react-flow__nodesselection-rect'))
    await drag(selection, { x: selection.x + 20, y: selection.y + 10 })
    await button(en.saveDraft).waitFor()
    for (const [id, origin] of [
        ['a1', first],
        ['a2', last]
    ])
        assert.ok((await node(id).boundingBox()).x > origin.x + 10)
    await button(en['flow.undo']).click()
    await button(en.saveDraft).waitFor({ state: 'detached' })
    const start = await center(node('a3'))
    await drag(start, { x: start.x - 42, y: start.y + 10 })
    await button(en.saveDraft).waitFor()
    assert.ok((await center(node('a3'))).x < start.x - 25)
    await button(en['flow.expandMenu']).click()
    await button(en['section.general']).click()
    await frame.getByText(en['flow.finish'], { exact: true }).waitFor()
    assert.ok((await center(node('a3'))).x < start.x - 25)
    await page.evaluate(() => {
        window.conflict = true
    })
    await button(en.saveDraft).click()
    await frame.getByText(en.draftConflict, { exact: true }).waitFor()
    assert.ok((await center(node('a3'))).x < start.x - 25)
    await page.evaluate(() => {
        window.conflict = false
    })
    await button(en['flow.undo']).click()
    await button(en.saveDraft).waitFor({ state: 'detached' })
    await button(en['flow.redo']).click()
    await button(en.saveDraft).waitFor()
    await page.keyboard.press('Control+s')
    await frame.getByText(en.draftSaved, { exact: true }).waitFor()
    await frame.locator('.react-flow__edge').nth(3).waitFor({ state: 'attached' })
    const moves = await page.evaluate(
        () => window.calls.filter((c) => c.input?.graph?.kind === 'orchestration').at(-1).input.graph.operations
    )
    assert.equal(moves.length, 1)
    assert.equal(moves[0].type, 'move')
    const handle = (id, port) => node(id).locator('[data-handleid="' + port + '"]')
    await drag(await center(handle('a1', 'agent-out')), await center(handle('a3', 'agent-in')))
    await frame.locator('.react-flow__edge').nth(4).waitFor({ state: 'attached' })
    await button(en['flow.undo']).click()
    const output = await center(handle('a1', 'agent-out'))
    await drag(output, { x: output.x, y: output.y + 90 })
    await frame.getByRole('dialog').getByPlaceholder(en.subagentNamePlaceholder).waitFor()
    await button(en.cancel).click()
    const failure = await center(handle('a1', 'route-fail'))
    await drag(failure, { x: failure.x + 48, y: failure.y + 88 })
    await button(en['wf.exit']).waitFor()
    assert.equal(await button(en['wf.entry']).count(), 0)
    await button(en['wf.exit']).click()
    await button(en['flow.apply']).click()
    await frame.locator('.react-flow__node-workflow').waitFor()
    await frame.locator('.react-flow__edge').nth(4).waitFor({ state: 'attached' })
    await button(en['flow.undo']).click()
    await frame.locator('.react-flow__node-workflow').waitFor({ state: 'detached' })
    await button(en['flow.fit']).click()
    await page.waitForTimeout(360)
}

async function assertCanvasControls(frame) {
    await assertFullCanvas(frame)
    const bounds = await frame.locator('main').evaluate((el) => {
        const box = (selector) => el.querySelector(selector).getBoundingClientRect()
        const zoom = box('[data-canvas-zoom]'),
            footer = box('footer')
        const menu = box('aside'),
            toolbar = box('[role=toolbar]')
        return {
            bottomGap: footer.x - zoom.right,
            topGap: Math.max(toolbar.left - menu.right, toolbar.top - menu.bottom),
            overflow: el.querySelector('[role=toolbar]').scrollWidth - el.querySelector('[role=toolbar]').clientWidth
        }
    })
    assert.ok(bounds.bottomGap > 0 && bounds.topGap > 0 && bounds.overflow <= 1, JSON.stringify(bounds))
}

// Send host theme updates to a live selection. CSS and numeric React Flow dimensions must move together.
async function testCanvasTheme({ frame, page, zh, button }) {
    const before = await assertFullCanvas(frame)
    for (const [rem, radius, buttonHeight] of [
        [14, '0px', '2rem'],
        [16, '0.75rem', '2.25rem'],
        [15, '10px', '2rem']
    ]) {
        await page.evaluate(
            ({ rem, radius, buttonHeight }) =>
                window.send({
                    type: 'init',
                    locale: 'zh-Hans',
                    theme: {
                        mode: 'dark',
                        density: rem === 16 ? 'default' : 'compact',
                        tokens: {
                            densityRootFontSize: rem + 'px',
                            radiusLg: radius,
                            radiusMd: 'max(0px, calc(' + radius + ' - 2px))',
                            radiusSm: 'max(0px, calc(' + radius + ' - 4px))',
                            buttonHeight,
                            buttonHeightSm: '1.75rem',
                            controlHeight: buttonHeight
                        }
                    }
                }),
            { rem, radius, buttonHeight }
        )
        const main = frame.locator('main')
        await main.evaluate(async (el, rem) => {
            for (let i = 0; i < 120; i++) {
                if (Number.parseFloat(getComputedStyle(el.querySelector('.react-flow__node')).width) === 16.5 * rem)
                    return
                await new Promise((resolve) => requestAnimationFrame(resolve))
            }
            throw Error('The canvas did not receive the new density')
        }, rem)
        const sizes = await main.evaluate((el) => {
            const read = (selector, prop) => parseFloat(getComputedStyle(el.querySelector(selector))[prop])
            return {
                panel: read('[data-orchestration] [data-slot=card]', 'width'),
                bar: read('[role=toolbar]', 'height'),
                buttonHeights: [...el.querySelectorAll('[role=toolbar] button')].map(
                    (b) => b.getBoundingClientRect().height
                ),
                inset: read('[role=toolbar]', 'paddingLeft'),
                handle: read('.react-flow__handle', 'width'),
                minimap: read('.react-flow__minimap', 'width'),
                corners: [
                    'aside [data-slot=card]',
                    '[role=toolbar]',
                    '[data-canvas-zoom]',
                    'footer',
                    '[data-orchestration] [data-slot=card]',
                    '.react-flow__node > div',
                    '.react-flow__minimap'
                ].map((s) => read(s, 'borderTopLeftRadius'))
            }
        })
        assert.equal(sizes.panel, rem * 20)
        assert.equal(sizes.bar, rem * (1 + parseFloat(buttonHeight)))
        assert.deepEqual(sizes.buttonHeights, Array(6).fill(rem * parseFloat(buttonHeight)))
        assert.equal(sizes.inset, (sizes.bar - sizes.buttonHeights[0]) / 2)
        assert.equal(sizes.minimap, 8.75 * rem)
        assert.ok(Math.abs(sizes.handle - 0.625 * rem) < 0.05)
        assert.ok(
            sizes.corners.every((v) => (radius === '0px' ? v === 0 : v >= 10)),
            JSON.stringify(sizes)
        )
        assert.equal(await assertFullCanvas(frame), before)
        assert.equal(await button(zh.saveDraft).count(), 0)
        if (rem !== 15) await capture(page, 'theme-' + rem)
        if (rem === 16) {
            await button(zh.edit).click()
            await frame.getByRole('tab', { name: zh['flow.run'] }).click()
            await frame.getByRole('switch', { name: zh['flow.mute'] }).click()
            await button(zh['flow.apply']).click()
            await button(zh.saveDraft).waitFor()
            for (const width of [320, 360, 640, 768, 1440]) {
                await page.setViewportSize({ width, height: 880 })
                await assertCanvasControls(frame)
            }
            await button(zh['flow.undo']).click()
            await button(zh.saveDraft).waitFor({ state: 'detached' })
            await frame.locator('.react-flow__node[data-id="a1"]').click()
            await checkPanel(frame, zh['flow.details'])
        }
    }
}

export async function testCompactGraph({ frame, button, zh, page }) {
    const section = async (value) => {
        await frame.getByRole('combobox', { name: zh.section, exact: true }).click()
        await frame.getByRole('option', { name: value, exact: true }).click()
    }
    await section(zh['section.orchestration'])
    const canvas = frame.locator('[data-orchestration]')
    const agent = canvas.locator('.react-flow__node[data-id="a0"]')
    await agent.waitFor()
    assert.ok(
        await canvas.evaluate((el) => el.scrollWidth <= el.clientWidth && el.getBoundingClientRect().height > 300)
    )
    assert.ok((await agent.boundingBox()).width > 200)
    await assertFullCanvas(frame)
    await assertCanvasControls(frame)
    await capture(page, 'compact')
    const jump = async (name) => {
        await canvas.getByRole('combobox', { name: zh['flow.locate'] }).click()
        await frame.getByRole('option', { name, exact: true }).click()
        await page.waitForTimeout(280)
    }
    await jump('Report')
    const report = await canvas.locator('.react-flow__node[data-id="a3"]').boundingBox()
    assert.ok(report.x > 0 && report.x + report.width < 360 && report.y > 160 && report.y < 540)
    await jump('Coordinator')
    await agent.click()
    await checkPanel(frame, zh['flow.details'])
    const inspector = frame.getByRole('region', { name: zh['flow.details'], exact: true })
    assert.ok(
        (await inspector.boundingBox()).y + (await inspector.boundingBox()).height <
            (await frame.locator('[data-canvas-zoom]').boundingBox()).y
    )
    await capture(page, 'compact-panel')
    await button(zh.edit).click()
    await frame.getByRole('tab', { name: zh['flow.run'] }).click()
    await frame.getByRole('switch', { name: zh['flow.retry'] }).click()
    await capture(page, 'compact-editor')
    assert.ok(await frame.getByRole('dialog').evaluate((el) => el.scrollWidth <= el.clientWidth))
    await button(zh.cancel).click()
    await frame.getByRole('alertdialog').getByRole('button').last().click()
    await button(zh.close).click()
    await page.setViewportSize({ width: 1440, height: 880 })
    await button(zh['flow.fit']).click()
    await page.waitForTimeout(350)
    await capture(page, 'desktop-zh')
    await page.setViewportSize({ width: 960, height: 800 })
    await assertCanvasControls(frame)
    await button(zh['flow.layout']).hover()
    await frame.getByRole('tooltip').filter({ hasText: zh['flow.layout'] }).waitFor()
    if (process.env.SETTINGS_SCREENSHOTS) {
        const bar = await frame.getByRole('toolbar').boundingBox()
        await page.screenshot({
            path: process.env.SETTINGS_SCREENSHOTS + '/toolbar-zh.png',
            clip: { x: bar.x - 20, y: 0, width: 980 - bar.x, height: bar.y + bar.height + 56 },
            animations: 'disabled'
        })
    }
    await page.mouse.move(5, 5)
    await page.setViewportSize({ width: 1440, height: 880 })
    await button(zh['flow.expandMenu']).click()
    await capture(page, 'desktop-menu-zh')
    await button(zh['flow.collapseMenu']).click()
    await canvas.locator('.react-flow__node[data-id="a1"]').click()
    await checkPanel(frame, zh['flow.details'])
    await capture(page, 'desktop-panel-zh')
    await testCanvasTheme({ frame, page, zh, button })
    await button(zh.close).click()
    const right = canvas.locator('.react-flow__node').filter({ hasText: 'Analyst 2' })
    await right.click()
    await inspector.waitFor()
    assert.ok((await inspector.boundingBox()).x + (await inspector.boundingBox()).width < (await right.boundingBox()).x)
    await button(zh.close).click()
    for (const width of [320, 640, 768, 1024]) {
        await page.setViewportSize({ width, height: 650 })
        await assertCanvasControls(frame)
    }
    await page.setViewportSize({ width: 360, height: 740 })
    await button(zh['flow.expandMenu']).click()
    await capture(page, 'compact-menu')
    await button(zh['section.workbench']).click()
    await frame.getByRole('heading', { name: zh['section.workbench'], level: 2 }).waitFor()
}
