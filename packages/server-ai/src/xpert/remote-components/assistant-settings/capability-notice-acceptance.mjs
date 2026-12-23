import assert from 'node:assert/strict'

export async function testCapabilityNotice({ page, frame, nav, button, en }) {
    const reads = () =>
        page.evaluate(() => window.calls.filter((c) => c.query?.parameters?.resource === 'capabilities').length)
    const before = await reads()
    await nav(en['section.capabilities'])
    assert.equal(await reads(), before, 'Use the list already loaded for voice settings')
    const toggle = frame.getByRole('switch').first()
    await button(en.reload).click()
    await page.waitForFunction(
        (n) => window.calls.filter((c) => c.query?.parameters?.resource === 'capabilities').length > n,
        before
    )
    await toggle.waitFor()
    assert.equal(await reads(), before + 1, 'Manual refresh must bypass the cache')
    await nav(en['section.general'])
    await nav(en['section.capabilities'])
    assert.equal(await reads(), before + 1)
    const top = () => toggle.evaluate((el) => el.getBoundingClientRect().top)
    const initial = await top()
    const notice = frame.locator('[data-sonner-toast]')
    const loading = notice.getByText(en.checkingCapabilities)

    await page.evaluate(() => {
        window.holdCheck = (reply, item) => {
            window.finishCheck = (ok) => {
                delete window.finishCheck
                reply({ item: ok ? item : null })
            }
        }
    })
    await toggle.click()
    await loading.waitFor()
    assert.equal(await toggle.isDisabled(), true)
    assert.equal(await top(), initial)
    await page.evaluate(() => window.finishCheck(false))
    await notice.getByText(en.capabilityCheckFailed).waitFor()
    assert.equal(await top(), initial)

    await notice.getByRole('button', { name: en.retry }).click()
    await page.waitForFunction(() => !!window.finishCheck)
    await page.evaluate(() => window.finishCheck(true))
    await notice.first().waitFor({ state: 'detached' })
    assert.equal(await toggle.isChecked(), true)
    assert.equal(await toggle.isEnabled(), true)
    assert.equal(await top(), initial)

    const enabled = await reads()
    await nav(en['section.general'])
    await frame.locator('nav').getByRole('button', { name: en['section.capabilities'], exact: true }).click()
    await toggle.waitFor()
    assert.equal(await toggle.isChecked(), true, 'The cached result cannot override a draft switch')
    assert.equal(await reads(), enabled)
    await toggle.click()
    await loading.waitFor()
    assert.equal(await top(), initial)
    await page.evaluate(() => {
        delete window.holdCheck
        window.finishCheck(true)
    })
    await notice.getByText(en.capabilitiesRefreshed).waitFor()
    assert.equal(await notice.count(), 1)
    assert.equal(await toggle.isChecked(), false)
    assert.equal(await toggle.isEnabled(), true)
    assert.equal(await top(), initial)
    const shown = Date.now()
    await notice.first().waitFor({ state: 'detached' })
    assert.ok(Date.now() - shown >= 1500, 'Completion toast should remain readable')
    const edited = await reads()
    await nav(en['section.general'])
    await nav(en['section.capabilities'])
    assert.equal(await reads(), edited, 'Keep the latest validation for the current unsaved selection')
    await button(en.discard).click()
    await button(en.confirm).click()
}
