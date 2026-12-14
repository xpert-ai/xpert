import assert from 'node:assert/strict'
export async function testWorkflows({ frame, page, zh, button }) {
    const capture = async (name) => {
        if (process.env.SETTINGS_SCREENSHOTS)
            await page.screenshot({
                path: process.env.SETTINGS_SCREENSHOTS + '/' + name + '.png',
                animations: 'disabled'
            })
    }
    const resize = async () => page.setViewportSize({ width: 1440, height: 880 })
    await resize()
    await page.evaluate(() =>
        window.send({
            type: 'init',
            locale: 'zh-Hans',
            theme: { mode: 'light' },
            initialQuery: { selectionId: 'assistant', parameters: { section: 'orchestration' } }
        })
    )
    const click = (key) => button(zh[key]).click()
    const step = (title) => frame.locator('.react-flow__node-workflow').filter({ hasText: title })
    const inspector = frame.getByRole('region', { name: zh['wf.properties'], exact: true })
    const field = (key) => inspector.getByRole('textbox', { name: zh[key], exact: true })
    const choose = async (label, name) => {
        await frame.getByRole('combobox', { name: zh[label], exact: true }).click()
        await frame.getByRole('option', { name, exact: true }).click()
    }
    const add = async (key, title) => {
        await click('wf.add')
        if (key === 'wf.entry') {
            await capture('palette')
            await frame.getByPlaceholder(zh['wf.search']).fill(zh[key])
        }
        await click(key)
        await field('wf.title').fill(title)
    }
    const apply = async () => {
        await click('flow.apply')
        await inspector.waitFor({ state: 'hidden' })
    }
    const fit = async () => {
        await click('flow.fit')
        await page.waitForTimeout(360)
    }
    const graph = () => page.evaluate(() => window.readCanvas('verify'))
    await frame.locator('.react-flow__node[data-id="a0"]').waitFor()
    await add('wf.entry', 'Order lookup')
    await field('wf.tool').fill('lookup_order')
    await click('wf.addArg')
    await field('wf.arg').fill('order_id')
    await apply()
    await add('wf.if', 'Check request')
    await click('wf.addCondition')
    await click('wf.addBranch')
    await capture('branches')
    await apply()
    await add('wf.answer', 'Reply')
    await field('wf.expression').fill('Result ')
    await click('wf.insert')
    await frame.getByRole('option', { name: /human.input/ }).click()
    assert.equal(await field('wf.expression').inputValue(), 'Result {{human.input}}')
    await apply()
    await add('wf.template', 'Format')
    await click('wf.addInput')
    await field('wf.alias').fill('query')
    await field('wf.code').fill('{{query}}')
    await apply()
    await add('wf.assign', 'Record')
    await apply()
    await add('wf.exit', 'Done')
    await apply()
    await fit()
    const link = async (from, to, port) => {
        await step(from).click()
        await inspector.waitFor()
        await click('flow.connect')
        if (port) await choose('wf.port', port)
        await choose('wf.to', to)
        await click('flow.apply')
    }
    await link('Order lookup', 'Check request')
    await link('Check request', 'Reply')
    await link('Check request', 'Format', zh['wf.branch'].replace('{number}', '2'))
    await link('Check request', 'Done', zh['wf.else'])
    await link('Format', 'Record')
    await link('Record', 'Done')
    await click('flow.connect')
    if (await frame.getByRole('combobox', { name: zh['flow.type'] }).count()) await choose('flow.type', zh['wf.route'])
    await choose('wf.to', 'Order lookup')
    await click('flow.apply')
    await page.evaluate(() => {
        window.conflict = true
    })
    await click('saveDraft')
    await frame.getByText(zh.draftConflict, { exact: true }).waitFor()
    assert.equal(await frame.locator('.react-flow__node-workflow').count(), 6)
    assert.equal((await graph()).workflows.length, 0)
    await page.evaluate(() => {
        window.conflict = false
    })
    await click('saveDraft')
    await frame.getByText(zh.draftSaved, { exact: true }).waitFor()
    const saved = await graph()
    assert.equal(saved.routes.length, 7)
    assert.equal(saved.workflows.length, 6)
    assert.equal(saved.routes.filter((c) => c.type === 'workflow').length, 1)
    assert.equal(saved.routes.filter((c) => c.port).length, 3)
    for (const n of saved.workflows) assert.ok(!n.key.startsWith('new_') && !n.readonly)
    await step('Check request').waitFor()
    await click('flow.layout')
    await frame.getByText(zh['flow.layoutApplied'], { exact: true }).waitFor({ state: 'hidden' })
    await capture('mixed')
    await step('Check request').click()
    await inspector.waitFor()
    await capture('mixed-panel')
    await click('close')
    await step('Reply').click()
    await field('wf.expression').fill('Updated {{human.input}}')
    await apply()
    await click('saveDraft')
    await step('Reply').getByText('Updated {{human.input}}', { exact: true }).waitFor()
    await fit()
    await step('Record').click()
    await click('wf.delete')
    await click('confirm')
    await click('saveDraft')
    await step('Record').waitFor({ state: 'detached' })
    await page.waitForFunction(async () => (await window.readCanvas('verify')).workflows.length === 5)
    const after = await graph()
    assert.equal(after.routes.length, 5)
    assert.equal(after.workflows.find((n) => n.title === 'Reply').config.promptTemplate, 'Updated {{human.input}}')
    await page.setViewportSize({ width: 360, height: 740 })
    await page.evaluate(() =>
        window.send({
            type: 'init',
            locale: 'zh-Hans',
            theme: { mode: 'dark' },
            initialQuery: { selectionId: 'assistant', parameters: { section: 'orchestration' } }
        })
    )
    await choose('flow.locate', 'Check request')
    await page.waitForTimeout(360)
    await step('Check request').click()
    await inspector.waitFor()
    assert.ok(
        await inspector.evaluate(
            (el) =>
                el.scrollWidth <= el.clientWidth &&
                el.getBoundingClientRect().top > 120 &&
                el.getBoundingClientRect().bottom < innerHeight
        )
    )
    await inspector.getByRole('button', { name: zh['flow.apply'] }).scrollIntoViewIfNeeded()
    await inspector.evaluate((el) => {
        el.scrollTop = 0
    })
    await capture('mixed-compact')
    await click('close')
}
