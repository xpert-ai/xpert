import assert from 'node:assert/strict'

export async function testManagement({ page, frame, nav, button, en }) {
    const t = (k) => en['mg.' + k]
    const click = async (key) =>
        frame
            .locator('[data-settings-body]')
            .getByRole('button', { name: t(key), exact: true })
            .click()
    const last = async () => page.evaluate(() => window.mutations?.at(-1))
    const dialog = frame.getByRole('alertdialog')
    const approve = async (name) => {
        await dialog.getByRole('button', { name, exact: true }).click()
        await dialog.waitFor({ state: 'hidden' })
    }
    await nav(en['section.web'])
    await click('qr')
    await frame.getByRole('img', { name: t('qr') }).waitFor()
    await click('embed')
    const tabs = frame.getByRole('tablist', { name: t('embedMode') })
    const iframe = tabs.getByRole('tab', { name: 'iframe', exact: true })
    const widget = tabs.getByRole('tab', { name: t('widget'), exact: true })
    const code = frame.getByRole('textbox', { name: t('embed'), exact: true })
    assert.equal(await iframe.getAttribute('aria-selected'), 'true')
    assert.ok(await widget.isVisible())
    const embedded = await code.inputValue()
    assert.match(embedded, /^<iframe src="https:\/\/example.org\/x-chatkit\/x\/sample"/)
    await click('copyCode')
    await frame.getByText(t('copied')).waitFor()
    assert.deepEqual(await last(), { op: 'copy', text: embedded })
    await widget.click()
    const floating = await code.inputValue()
    assert.match(floating, /assets\/embed\.min\.js/)
    await click('copyCode')
    await page.waitForFunction((text) => window.mutations?.at(-1)?.text === text, floating)
    assert.deepEqual(await last(), { op: 'copy', text: floating })
    await widget.press('ArrowLeft')
    await frame.getByRole('tab', { name: 'iframe', selected: true }).waitFor()
    assert.equal(await code.inputValue(), embedded)
    await frame.getByRole('switch', { name: t('public'), exact: true }).click()
    await frame.getByRole('switch', { name: t('workbenchOnly'), exact: true }).click()
    await frame.getByText(t('workbenchHint')).waitFor()
    await frame.getByRole('switch', { name: t('ding'), exact: true }).click()
    assert.equal(await button(t('apply')).isDisabled(), true)
    await frame.getByRole('combobox', { name: t('binding') }).click()
    await frame.getByRole('option', { name: 'Company' }).click()
    await click('apply')
    await frame.getByText(t('applied')).waitFor()
    assert.deepEqual(await last(), {
        op: 'web',
        revision: 'saved',
        enabled: true,
        public: true,
        publicWorkbenchOnly: true,
        dingtalk: { enabled: true, integrationId: 'd' }
    })
    await nav(en['section.api'])
    await frame.getByText(/••••1234/).waitFor()
    await click('copyKey')
    await frame.getByText(t('copied')).waitFor()
    assert.deepEqual(await last(), { op: 'copyKey', id: 'first' })
    await click('revoke')
    await approve(en.cancel)
    assert.equal((await last()).op, 'copyKey')
    await click('revoke')
    await approve(t('revoke'))
    await frame.getByText(t('revoked')).waitFor()
    assert.deepEqual(await last(), { op: 'revoke', id: 'first' })
    await click('issue')
    await approve(t('issue'))
    await frame.getByText(t('issued')).waitFor()
    assert.deepEqual(await last(), { op: 'issue' })
    await click('disable')
    await approve(en.confirm)
    await frame.getByText(t('applied')).waitFor()
    assert.deepEqual(await last(), { op: 'api', revision: 'saved', enabled: false })
    await nav(en['section.advanced'])
    await frame.getByLabel(t('name'), { exact: true }).fill('sample-copy')
    await click('duplicate')
    await approve(en.confirm)
    await frame.getByText(t('duplicated')).waitFor()
    assert.equal((await last()).name, 'sample-copy')
    for (const draft of [false, true]) {
        await click(draft ? 'draft' : 'published')
        await frame.getByText(t('exported')).waitFor()
        assert.deepEqual(await last(), { op: 'export', draft })
    }
    const file = frame.locator('[data-settings-body] input[type=file]')
    await file.setInputFiles({ name: 'invalid.txt', mimeType: 'text/plain', buffer: Buffer.from('test') })
    await frame.getByText(t('fileError')).waitFor()
    await file.setInputFiles({ name: 'test.yaml', mimeType: 'application/yaml', buffer: Buffer.from('team: {}') })
    await click('import')
    await approve(en.cancel)
    assert.equal((await last()).op, 'export')
    await click('import')
    await approve(t('overwrite'))
    await frame.getByText(t('imported')).waitFor()
    assert.deepEqual(await last(), { op: 'import', revision: 'saved', content: 'team: {}' })
    await page.evaluate(() => {
        window.noKeyAccess = true
        window.unpublished = true
    })
    await nav(en['section.api'])
    await frame.getByText(t('restricted')).waitFor()
    assert.equal(await button(t('issue')).count(), 0)
    await nav(en['section.advanced'])
    assert.equal(await button(t('published')).isDisabled(), true)
    await nav(en['section.general'])
}

export async function testSharing({ page, frame, nav, button, en, sharing }) {
    await page.evaluate(() => {
        window.sharingDenied = 'load'
    })
    await nav(en['section.sharing'])
    await frame.getByText(sharing.sharingDenied, { exact: true }).waitFor()
    assert.equal(await button(sharing.retry).count(), 0)
    await nav(en['section.general'])
    await page.evaluate(() => {
        window.sharingDenied = undefined
        window.sharingOffline = true
    })
    await nav(en['section.sharing'])
    await frame.getByRole('status').filter({ hasText: sharing.sharingFailed }).waitFor()
    await page.evaluate(() => {
        window.sharingOffline = false
    })
    await button(sharing.retry).click()
    await frame.getByText('Owner', { exact: true }).waitFor()
    await frame.getByText('Shared space').waitFor()
    assert.equal(await button(en.publish).count(), 0)
    await button(sharing.removeMember + ' Sam').click()
    await button(en['section.general']).click()
    await frame.getByRole('alert').waitFor()
    await button(sharing.cancel).click()
    await button(sharing.removeMember + ' Sam').waitFor()
    await button(sharing.removeMember + ' Sam').click()
    const recipientSearch = frame.getByRole('searchbox', { name: sharing.searchRecipients })
    const offset = await recipientSearch.evaluate((input) => {
        const field = input.getBoundingClientRect()
        const icon = input.previousElementSibling.getBoundingClientRect()
        return Math.abs(icon.top + icon.height / 2 - (field.top + field.height / 2))
    })
    assert.ok(offset <= 0.5, 'Center the search icon within the input')
    const searches = (query) =>
        page.evaluate(
            (query) =>
                window.calls.filter(
                    (c) => c.query?.parameters?.resource === 'sharingCandidates' && c.query.parameters.search === query
                ).length,
            query
        )
    const closeSearch = async () => {
        await recipientSearch.press('Escape')
        await button('Alex').waitFor({ state: 'hidden' })
    }
    const checkSuggestions = async () => {
        await button('Alex').waitFor()
        await button('Design').waitFor()
    }
    await recipientSearch.click()
    await checkSuggestions()
    assert.equal(await searches(''), 2)
    await closeSearch()
    await recipientSearch.click()
    await checkSuggestions()
    await recipientSearch.fill('A')
    await recipientSearch.fill('Alex')
    await checkSuggestions()
    assert.equal(await searches('A'), 0)
    assert.equal(await searches('Alex'), 2)
    await closeSearch()
    await recipientSearch.click()
    await checkSuggestions()
    await recipientSearch.fill('')
    await checkSuggestions()
    assert.equal(await searches(''), 2)
    assert.equal(await searches('Alex'), 2)
    for (let n = 0; n < 2; n++) {
        await recipientSearch.fill('pages')
        await button(sharing.more).click()
        await button('Taylor').waitFor()
        await button('Alex').waitFor()
        await frame.getByText(sharing.noRecipients, { exact: true }).waitFor()
        await closeSearch()
        await recipientSearch.fill('')
        await checkSuggestions()
    }
    assert.equal(await searches('pages'), 3, 'Reuse both pages and the empty group result')
    await page.evaluate(() => {
        window.sharingDenied = 'candidates'
    })
    await recipientSearch.fill('restricted')
    await frame.getByText(sharing.sharingEditDenied, { exact: true }).first().waitFor()
    await page.evaluate(() => {
        window.sharingDenied = undefined
    })
    const addRecipients = async () => {
        for (const recipient of ['Alex', 'Design']) {
            await recipientSearch.fill(recipient)
            await button(recipient).click()
        }
    }
    await addRecipients()
    assert.equal(await searches('Alex'), 4, 'Denied searches invalidate old candidates')
    await page.evaluate(() => {
        window.sharingDenied = 'save'
    })
    await button(sharing.saveGrants).click()
    await frame.getByText(sharing.sharingEditDenied, { exact: true }).first().waitFor()
    assert.equal(await button(sharing.saveGrants).isDisabled(), true)
    await page.evaluate(() => {
        window.sharingDenied = undefined
    })
    await button(sharing.cancel).click()
    await button(sharing.removeMember + ' Sam').click()
    await addRecipients()
    assert.equal(await searches('Alex'), 6, 'A failed save must also invalidate candidates')
    await button(sharing.saveGrants).click()
    await frame.getByText(sharing.saved, { exact: true }).waitFor()
    await recipientSearch.fill('Alex')
    await checkSuggestions()
    assert.equal(await searches('Alex'), 8, 'Recheck candidates after saving grants')
    await recipientSearch.fill('stale')
    await frame.getByText(sharing.sharingFailed, { exact: true }).first().waitFor()
    assert.equal(await frame.getByText(sharing.sharingEditDenied, { exact: true }).count(), 0)
    await closeSearch()
    assert.deepEqual(await page.evaluate(() => window.delta), {
        add: ['new'],
        remove: ['old'],
        groups: { groupIds: ['group'], revision: 'revision' }
    })
    await nav(en['section.general'])
    await page.evaluate(() => {
        window.readOnly = true
    })
    await nav(en['section.sharing'])
    await frame.getByText('Alex', { exact: true }).waitFor()
    assert.equal(await recipientSearch.count(), 0)
    assert.equal(await button(sharing.saveGrants).count(), 0)
    assert.equal(await button(sharing.removeMember + ' Alex').count(), 0)
    await nav(en['section.general'])
    for (const sectionRequest of [1, 2]) {
        await page.evaluate(
            (sectionRequest) =>
                window.send({
                    type: 'init',
                    locale: 'en',
                    initialQuery: { selectionId: 'assistant', parameters: { section: 'sharing', sectionRequest } }
                }),
            sectionRequest
        )
        await frame.getByText('Alex', { exact: true }).waitFor()
        await nav(en['section.general'])
    }
}
