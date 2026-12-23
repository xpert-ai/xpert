import assert from 'node:assert/strict'

export const templateResources = {
    templateSetup: {
        assistantId: 'assistant',
        currentTemplate: {
            catalogId: 'ledger',
            key: 'ledger',
            source: 'plugin',
            provider: 'Finance',
            version: '1.2.0'
        },
        state: { revision: 1, preferences: {}, connectors: {} },
        connectors: [
            {
                key: 'docs',
                provider: 'drive',
                required: true,
                purpose: 'Documents',
                status: 'requires_auth',
                options: [{ bindingId: 'work', label: 'Work drive', status: 'ready' }]
            }
        ],
        routines: []
    },
    templateSources: [
        { id: 'ledger', title: 'General ledger', source: 'plugin' },
        { id: 'alternate', title: 'Alternate', source: 'shared' }
    ],
    templateUpgrade: {
        revision: '1',
        sourceHash: 'hash',
        templateId: 'ledger',
        version: '2.0.0',
        releaseNotes: '',
        baselineAvailable: true,
        blocked: [],
        changes: [{ section: 'models', conflict: true, before: 'Current model', after: 'New model' }]
    }
}

export async function testTemplateSetup({ page, frame, nav, button, en }) {
    await nav(en['section.template'])
    const body = frame.locator('[data-settings-body]')
    const showAdvanced = body.getByRole('button', { name: en.templateAdvanced, exact: true })
    const target = body.getByRole('combobox', { name: en.templateSource, exact: true })
    const lastCheck = () =>
        page.evaluate(
            () => window.calls.findLast((c) => c.query?.parameters?.resource === 'templateUpgrade')?.query.parameters
        )
    for (const value of ['General ledger', 'Finance', '1.2.0']) {
        await body.getByText(value, { exact: true }).waitFor()
    }
    assert.equal(await showAdvanced.getAttribute('aria-expanded'), 'false')
    assert.equal(await target.count(), 0)
    assert.equal(await lastCheck(), undefined)
    const select = async (name, option) => {
        const trigger = body.getByRole('combobox', { name, exact: true })
        assert.equal(await trigger.getAttribute('data-slot'), 'select-trigger')
        await trigger.click()
        await frame.getByRole('option', { name: option, exact: true }).click()
    }
    await select('Documents', 'Work drive')
    await frame.getByText(en.templateSaved, { exact: true }).waitFor()
    assert.deepEqual(
        await page.evaluate(() => window.calls.find((c) => c.actionKey === 'templateSetupUpdate').input.connector),
        { key: 'docs', selection: { choice: 'binding', bindingId: 'work' } }
    )
    await button(en.templateCheckUpdates).click()
    await button(en.templateApplyUpdate).waitFor()
    assert.deepEqual(await lastCheck(), { resource: 'templateUpgrade' })
    await body.getByText('1.2.0', { exact: true }).waitFor()
    await body.getByText(en.templateVersion + ': 2.0.0', { exact: true }).waitFor()
    await select(en.templateChooseChange, en.templateReplace)
    await button(en.templateApplyUpdate).click()
    await frame.getByText(en.templateUpgradeSaved, { exact: true }).waitFor()
    assert.deepEqual(
        await page.evaluate(() => window.calls.find((c) => c.actionKey === 'templateUpgradeApply').input),
        { revision: '1', sourceHash: 'hash', choices: { models: 'replace' } }
    )
    await showAdvanced.click()
    assert.equal(await button(en.templatePreviewSwitch).isDisabled(), true)
    await target.click()
    assert.equal(await frame.getByRole('option', { name: /General ledger/ }).count(), 0)
    await page.keyboard.press('Escape')
    await button(en.templateSync).click()
    const dialog = frame.getByRole('alertdialog', { name: en.templateSync })
    await dialog.getByRole('button', { name: en.cancel }).click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(await page.evaluate(() => window.calls.some((c) => c.actionKey === 'templateSync')), false)
    const previewSwitch = async () => {
        await select(en.templateSource, 'Alternate · ' + en.templateOriginShared)
        await button(en.templateApplyUpdate).waitFor({ state: 'hidden' })
        await page.evaluate(() => {
            window.templateResources.templateUpgrade.templateId = 'alternate'
        })
        await button(en.templatePreviewSwitch).click()
        await button(en.templateApplySwitch).waitFor()
        assert.deepEqual(await lastCheck(), { resource: 'templateUpgrade', targetTemplateId: 'alternate' })
    }
    await previewSwitch()
    await showAdvanced.click()
    await button(en.templateApplySwitch).waitFor({ state: 'hidden' })
    await showAdvanced.click()
    assert.equal(await button(en.templatePreviewSwitch).isDisabled(), true)
    await previewSwitch()
    await page.evaluate(() => {
        window.templateResources.templateUpgrade.templateId = 'ledger'
    })
    await button(en.templateCheckUpdates).click()
    await button(en.templateApplyUpdate).waitFor()
    assert.deepEqual(await lastCheck(), { resource: 'templateUpgrade' })
    assert.equal(await showAdvanced.getAttribute('aria-expanded'), 'false')
    await showAdvanced.click()
    await previewSwitch()
    await button(en.templateCompare).click()
    await body.getByText('New model', { exact: true }).waitFor()
    const advancedPanel = body.locator('[data-slot="accordion-content"]').filter({ hasText: en.templateApplySwitch })
    assert.ok(
        await advancedPanel.evaluate(async (panel) => {
            await Promise.allSettled(
                panel
                    .getAnimations({ subtree: true })
                    .filter((animation) => animation.effect?.getTiming().iterations === 1)
                    .map((animation) => animation.finished)
            )
            return panel.scrollHeight <= panel.clientHeight + 1
        }),
        'Advanced actions must grow with the preview and comparison'
    )
    assert.equal(await button(en.templateApplySwitch).isDisabled(), true)
    await select(en.templateChooseChange, en.templateKeep)
    assert.equal(await button(en.templateApplySwitch).isEnabled(), true)
    await select(en.templateChooseChange, en.templateReplace)
    await page.evaluate(() => {
        window.templateResources.templateSetup.currentTemplate = {
            catalogId: 'alternate',
            key: 'alternate',
            source: 'shared',
            version: '2.0.0'
        }
        Object.assign(window.templateResources.templateUpgrade, {
            changes: [],
            operation: { id: 'op', state: 'draft', canResume: true, canRollback: true }
        })
    })
    await button(en.templateApplySwitch).click()
    await frame.getByText(en.templateUpgradeSaved, { exact: true }).waitFor()
    assert.deepEqual(
        await page.evaluate(() => window.calls.findLast((c) => c.actionKey === 'templateUpgradeApply').input),
        { revision: '1', sourceHash: 'hash', targetTemplateId: 'alternate', choices: { models: 'replace' } }
    )
    await body.getByText('Alternate', { exact: true }).waitFor()
    await body.getByText('2.0.0', { exact: true }).waitFor()
    await button(en.templatePublishUpdate).waitFor()
    await button(en.templateRollback).waitFor()
    assert.deepEqual(await lastCheck(), { resource: 'templateUpgrade' })
    await showAdvanced.click()
    await button(en.templateSync).click()
    await dialog.getByRole('button', { name: en.confirm }).click()
    await frame.getByText(en.templateSyncSuccess, { exact: true }).waitFor()
    await nav(en['section.general'])
    await page.evaluate(() => {
        window.templateResources.templateSetup.currentTemplate = {
            catalogId: 'legacy',
            key: 'Legacy',
            source: 'builtin'
        }
        window.templateResources.templateSetup.connectors = []
    })
    await nav(en['section.template'])
    for (const value of ['Legacy', en.templateOriginBuiltin, en.templateNotRecorded]) {
        await body.getByText(value, { exact: true }).waitFor()
    }
    await nav(en['section.general'])
    await page.evaluate(() => {
        window.templateResources.templateSetup.currentTemplate = null
    })
    await nav(en['section.template'])
    await body.getByText(en.templateUnlinked, { exact: true }).waitFor()
    assert.equal(await button(en.templateCheckUpdates).count(), 0)
    assert.equal(await showAdvanced.count(), 0)
}
