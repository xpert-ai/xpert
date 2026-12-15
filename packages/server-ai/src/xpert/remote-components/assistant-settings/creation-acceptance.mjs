import assert from 'node:assert/strict'
export async function testCreation({ page, frame, button, zh }) {
    const id = 'f124025e-85e2-4ebb-bbdc-66ff8109b49d'
    await page.setViewportSize({ width: 1200, height: 760 })
    await page.evaluate((id) => {
        const initialQuery = { selectionId: id, parameters: { targetAssistantId: id, section: 'orchestration' } }
        window.calls.length = 0
        window.send({ type: 'init', locale: 'zh-Hans', initialQuery })
        window.send({ type: 'init', locale: 'zh-Hans', initialQuery, theme: { mode: 'dark' } })
    }, id)
    await button(zh.targetSettings).waitFor()
    await page.waitForFunction(() => window.calls.some((m) => m.payload?.resource === 'orchestration'))
    const requests = await page.evaluate(() =>
        window.calls.filter((m) => m.type === 'requestData' || m.commandKey === 'assistant_settings_target')
    )
    assert.ok(requests.some((m) => m.payload?.resource === 'settings'))
    assert.ok(requests.every((m) => m.payload?.id === id))

    await page.evaluate((id) => {
        window.send({
            type: 'init',
            locale: 'zh-Hans',
            initialQuery: { selectionId: id, parameters: { creationReceipt: id } }
        })
    }, id)
    const status = frame.getByRole('status').filter({ hasText: zh.installationrunning })
    await status.waitFor()
    await frame.getByRole('status').filter({ hasText: zh.installationsucceeded }).waitFor()
    await button(zh.targetSettings).click()
    await frame.getByRole('button', { name: /YAML/ }).waitFor()
}
