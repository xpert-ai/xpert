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
