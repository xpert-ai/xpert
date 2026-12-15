import assert from 'node:assert/strict'

const image = { type: 'image', value: 'https://example.test/demo-icon.svg' }
const logo = {
    type: 'svg',
    value: '<!DOCTYPE svg><svg viewBox="0 0 20 20"><circle fill="currentColor" cx="10" cy="10" r="9"/></svg>',
    color: '#146fcb'
}

function remote(title, selectUrl, value, multiple = false) {
    return {
        type: multiple ? 'array' : 'string',
        title,
        default: value,
        'x-ui': { component: 'remoteSelect', selectUrl, multiple }
    }
}

export const identityResources = {
    assistant: {
        providers: [
            {
                name: 'qr',
                label: 'QR',
                icon: image,
                quick: {},
                exists: false,
                enabled: false,
                config: {},
                instructions: ''
            },
            {
                name: 'custom',
                label: 'Custom',
                icon: logo,
                exists: false,
                enabled: false,
                config: {},
                instructions: '',
                schema: {
                    type: 'object',
                    properties: {
                        vendor: remote('Connector provider', '/api/connector/provider-options', 'test'),
                        account: remote('Account', '/api/connector/select-options', 'first'),
                        integrations: remote('Integrations', '/api/integration/select-options', ['calendar'], true)
                    }
                }
            }
        ]
    },
    connectorProviders: [{ value: 'test', label: 'Test connector', icon: logo }],
    connectors: [
        { value: 'first', label: 'Shared account', avatarUrl: image.value },
        { value: 'second', label: 'No image', avatarUrl: 'https://example.test/missing.svg' },
        { value: 'third', label: 'Provider default', avatarUrl: 'https://example.test/missing.svg', icon: logo }
    ],
    integrations: [{ value: 'calendar', label: 'Calendar', icon: { type: 'emoji', value: '📅' } }]
}

export const capabilityOptions = [
    {
        key: 'plugin-custom',
        label: 'Custom',
        required: false,
        available: true,
        icon: logo,
        description: 'Organize a launch',
        guide: {
            category: 'project',
            examples: [
                { prompt: 'Plan the release', result: 'Three tasks' },
                { prompt: 'Check status', result: 'One due' }
            ],
            usageNotes: 'Requires a project',
            relatedCapabilities: [
                { key: 'desktop-shell', hint: 'Need a terminal?' },
                { key: 'plugin-custom', hint: 'Self reference' },
                { key: 'missing', hint: 'Missing reference' }
            ]
        }
    },
    {
        key: 'code-review',
        label: 'Review',
        required: true,
        available: true,
        icon: image,
        guide: { category: 'development', usageNotes: 'Review notes' }
    },
    {
        key: 'desktop-shell',
        label: 'Local shell',
        description: 'Run local commands',
        reason: 'Desktop required',
        guide: { category: 'development', examples: [{ prompt: 'Run my tests', result: 'Tests passed' }] },
        required: false,
        available: false,
        icon: { type: 'emoji', value: '💻' }
    },
    { key: 'realtime-voice', label: 'Voice', required: false, available: true, guide: { category: 'conversation' } },
    {
        key: 'invalid',
        label: 'Invalid',
        required: false,
        available: true,
        icon: { type: 'unknown', value: 'test' },
        guide: { category: 'future', examples: [{ result: false }] }
    },
    {
        key: 'broken',
        label: 'Broken',
        required: false,
        available: true,
        icon: { type: 'image', value: 'https://example.test/missing.svg' }
    }
]

export async function testCapabilityIcons(frame, en) {
    const category = (name) => frame.getByRole('tab', { name: en['capability.' + name], exact: true })
    for (const option of capabilityOptions) {
        const name = option.guide?.category
        await category(name && name !== 'future' ? name : 'other').click()
        const toggle = frame.getByRole('switch', { name: option.label, exact: true })
        const row = frame.locator('[data-capability]').filter({ has: toggle })
        const avatar = row.locator('[data-slot="avatar"][aria-hidden="true"]')
        if (option.icon === logo) {
            await avatar.locator('img[src^="data:image/svg+xml"]').waitFor()
            assert.equal(await avatar.locator('svg').count(), 0)
        } else if (option.icon === image) {
            await avatar.locator('img[src="' + image.value + '"]').waitFor()
        } else if (option.icon?.type === 'emoji') {
            await avatar.getByText(option.icon.value).waitFor()
        } else {
            await avatar.locator('svg[data-icon-provider="hugeicons"][data-icon-name="Puzzle"]').waitFor()
        }
        assert.equal(await toggle.isDisabled(), option.required || !option.available)
        assert.equal(await toggle.isChecked(), option.required || option.key === 'realtime-voice')
    }
    assert.equal(await frame.locator('[data-capability] [aria-expanded]').count(), 0)
    await category('project').click()
    const custom = frame.getByRole('switch', { name: 'Custom', exact: true })
    const trigger = frame.locator('[data-capability="plugin-custom"] [aria-expanded]')
    await trigger.press('Enter')
    await frame.getByText('Plan the release').waitFor()
    await frame.getByText('One due').waitFor()
    await frame.getByText('Requires a project').waitFor()
    assert.equal(await frame.getByText(/Self reference|Missing reference/).count(), 0)
    assert.equal(await custom.isChecked(), false)
    await frame.getByRole('button', { name: 'Local shell', exact: true }).click()
    await frame.getByText('Run local commands').waitFor()
    await frame.getByText('Desktop required').waitFor()
    await frame.getByText('Tests passed').waitFor()
    assert.equal(await category('development').getAttribute('aria-selected'), 'true')
    const shell = frame.getByRole('switch', { name: 'Local shell' })
    assert.equal(await shell.isDisabled(), true)
    assert.equal(await shell.isChecked(), false)
    await frame.locator('[data-capability="code-review"] [aria-expanded]').click()
    await frame.getByText('Review notes').waitFor()
    await frame.getByText('Tests passed').waitFor({ state: 'hidden' })
    await category('project').click()
    assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
    assert.equal(await custom.isChecked(), false)
}

export async function testProviderIcons({ frame, button, en }) {
    const artwork = '[data-slot="avatar-image"][src^="data:image/svg+xml"]'
    await frame.locator('[data-slot="avatar-image"][src="' + image.value + '"]').waitFor()
    await frame.locator(artwork).waitFor()
    await button(en.configure).click()
    await frame.getByRole('heading', { name: 'Custom' }).locator(artwork).waitFor()
    await frame.getByRole('combobox', { name: 'Connector provider' }).locator(artwork).waitFor()
    await button('Calendar').getByText('📅').waitFor()
    const account = frame.getByRole('combobox', { name: 'Account', exact: true })
    await account.locator('[data-slot=avatar-image]').waitFor()
    await account.click()
    const option = (name) => frame.getByRole('option', { name, exact: true })
    await option('Shared account').locator('[data-slot=avatar-image]').waitFor()
    await option('No image').locator('[data-slot=avatar-fallback] svg[data-icon-provider=hugeicons]').waitFor()
    await option('Provider default').locator(artwork).waitFor()
    await option('Provider default').click()
    await account.locator(artwork).waitFor()
    assert.equal(await frame.locator('svg:not([data-icon-provider="hugeicons"])').count(), 0)
    await button(en.cancel).click()
}
