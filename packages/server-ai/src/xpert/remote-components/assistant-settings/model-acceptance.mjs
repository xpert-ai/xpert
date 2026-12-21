import assert from 'node:assert/strict'

export async function testModelSelection({
    page,
    frame,
    en,
    button,
    modelSearch,
    modelItems,
    brandIcon,
    assertHugeicons
}) {
    const primary = button(en.primaryModel)
    const catalogCount = () =>
        page.evaluate(
            () =>
                window.calls.filter(
                    (c) => c.query?.parameters?.resource === 'models' && c.query.parameters.modelType === 'llm'
                ).length
        )
    const fallbackIcon = '[data-slot="avatar-fallback"] svg[data-icon-name="Boxes"]'
    await primary.locator(brandIcon).waitFor()
    await primary.getByText('128K context').waitFor()
    await primary.getByText(en.modelParallel).waitFor()
    assert.equal(await primary.getByText(en.modelTools, { exact: true }).count(), 0)
    const reads = await catalogCount()
    await primary.click()
    await modelSearch.waitFor()
    await frame.locator('[data-slot=command-input]:focus').waitFor()
    assert.equal(await modelItems.count(), 3)
    const followPrimary = modelItems.filter({ hasText: en.followPrimary })
    await followPrimary.locator(brandIcon).waitFor()
    await followPrimary.click()
    await primary.getByText(en.followPrimary).waitFor()
    await primary.getByText('Demo Plus').waitFor()
    await primary.getByText(/Demo provider.*Lab/).waitFor()
    await primary.locator(brandIcon).waitFor()
    await primary.click()
    await followPrimary.and(frame.locator('[data-checked=true]')).waitFor()
    await modelItems.filter({ hasText: 'Lab' }).filter({ hasNotText: en.followPrimary }).click()
    await primary.getByText('128K context').waitFor()
    assert.equal(await primary.getByText(en.followPrimary).count(), 0)
    await primary.click()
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
    assert.equal(await modelItems.count(), 7)
    await modelItems.filter({ hasText: 'Connection · 12345678' }).waitFor()
    await modelSearch.fill('92345678')
    await modelItems.filter({ hasText: 'Connection · 92345678' }).waitFor()
    assert.equal(await modelItems.count(), 1)
    await modelSearch.clear()
    const exampleProvider = frame.getByRole('button', { name: /Example AI/ })
    await exampleProvider.click()
    await exampleProvider.press('ArrowRight')
    await frame.locator('[data-slot=command-input]:focus').waitFor()
    assert.equal(await modelItems.count(), 2)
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
}
