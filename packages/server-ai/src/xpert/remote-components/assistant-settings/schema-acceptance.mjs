import assert from 'node:assert/strict'

export const sampleProvider = {
    name: 'sample',
    label: 'Form example',
    skills: false,
    schema: {
        type: 'object',
        required: ['rules'],
        properties: {
            percent: {
                type: 'number',
                default: 60,
                'x-ui': { component: 'slider', inputs: { min: 0, max: 100, step: 5 } }
            },
            token: { type: 'string', 'x-ui': { component: 'secretInput', revealable: true } },
            private: { type: 'string', writeOnly: true, default: 'hidden' },
            session: { type: 'string', 'x-ui': { component: 'secretInput', persist: false } },
            show: { type: 'boolean', default: false, 'x-ui': { component: 'checkbox' } },
            mode: {
                type: 'string',
                enum: ['a', 'b'],
                default: 'b',
                'x-ui': { enumLabels: { a: 'First', b: 'Second' }, visibleWhen: { name: 'show', value: true } }
            },
            rules: {
                type: 'array',
                minItems: 1,
                'x-ui': { span: 2 },
                items: {
                    type: 'object',
                    required: ['name'],
                    'x-ui': { cols: 2 },
                    properties: {
                        name: { type: 'string', title: 'Rule name' },
                        count: { type: 'integer', default: 1, minimum: 1, maximum: 3 },
                        args: {
                            type: 'string',
                            'x-ui': { component: 'code-editor', inputs: { language: 'json' }, span: 2 }
                        }
                    }
                }
            },
            models: { type: 'array', items: { type: 'object', 'x-ui': { component: 'ai-model-select' } } }
        }
    }
}

export async function testSchemaForm({ frame, editor, button, editButton, en, savedNodes, assertHugeicons }) {
    await button(en.addMiddleware).click()
    await editButton(sampleProvider.label).click()
    const save = editButton(en.saveToDraft)
    assert.ok(await save.isDisabled())
    assert.equal(await editor.locator('[data-path="/private"],[data-path="/session"]').count(), 0)
    const token = editor.getByLabel('token', { exact: true })
    assert.equal(await token.getAttribute('type'), 'password')
    await editButton('Show value').click()
    assert.equal(await token.getAttribute('type'), 'text')
    await editButton('Hide value').click()
    const slider = editor.getByRole('slider', { name: 'percent' })
    assert.equal(await slider.getAttribute('aria-valuenow'), '60')
    await slider.press('ArrowRight')
    assert.equal(await editor.getByRole('spinbutton', { name: 'percent' }).inputValue(), '65')
    const mode = editor.getByRole('combobox', { name: 'mode' })
    assert.equal(await mode.count(), 0)
    await editor.getByRole('checkbox', { name: 'show' }).click()
    await mode.getByText('Second').waitFor()
    await editButton('Add item · rules').click()
    assert.ok(await save.isDisabled())
    await editor.getByLabel('Rule name', { exact: true }).fill('Review')
    assert.ok(await save.isEnabled())
    const count = editor.getByRole('spinbutton', { name: 'count' })
    await count.fill('4')
    assert.ok(await save.isDisabled())
    await count.fill('2')
    const args = editor.getByRole('textbox', { name: 'args' })
    await args.fill('{')
    assert.ok(await save.isDisabled())
    await args.fill('{"type":"object"}')
    await editButton('Add item · rules').click()
    await editButton('Remove item · rules · 2').click()
    assert.equal(await args.inputValue(), '{"type":"object"}')
    await editButton('Add item · models').click()
    const picker = editor.locator('[data-path="/models/0"]').getByRole('button').first()
    await picker.waitFor()
    assert.ok(await save.isDisabled())
    await picker.click()
    await frame.getByPlaceholder(en.searchModels).fill('Chat Two')
    await frame.locator('[data-slot=command-item]').filter({ hasText: 'Chat Two' }).click()
    await picker.getByText('Chat Two').waitFor()
    assert.ok(await save.isEnabled())
    await editButton('Remove item · models · 1').click()
    await assertHugeicons('Schema form')
    await save.click()
    await editor.waitFor({ state: 'hidden' })
    const node = (await savedNodes()).at(-1)
    assert.deepEqual(node.options, {
        percent: 65,
        show: true,
        mode: 'b',
        rules: [{ name: 'Review', count: 2, args: '{"type":"object"}' }],
        models: []
    })
}
