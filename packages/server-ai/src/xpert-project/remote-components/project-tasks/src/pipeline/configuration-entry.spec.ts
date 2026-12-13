/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { projectPipelineCatalogSchema } from '@xpert-ai/contracts'
import { ParameterField, PipelineConfiguration } from './configuration'
import { RuntimeConfiguration } from './runtime-configuration'
import { request } from '../bridge'

jest.mock('../bridge', () => ({ request: jest.fn() }))
jest.mock('./budget-configuration', () => ({ BudgetConfiguration: () => null }))
jest.mock('@xpert-ai/shadcn-ui', () => {
    const React = jest.requireActual<typeof import('react')>('react')
    const box = ({ children }: { children?: React.ReactNode }) => React.createElement('div', null, children)
    const DialogContext = React.createContext(false)
    return {
        Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) =>
            React.createElement('button', props, children),
        Dialog: ({ open, children }: { open: boolean; children: React.ReactNode }) =>
            React.createElement(DialogContext.Provider, { value: open }, children),
        DialogTrigger: box,
        DialogContent: ({ children }: { children?: React.ReactNode }) =>
            React.useContext(DialogContext) ? React.createElement('section', { role: 'dialog' }, children) : null,
        DialogHeader: box,
        DialogFooter: box,
        DialogClose: box,
        Label: box,
        Checkbox: ({
            onCheckedChange,
            ...props
        }: React.InputHTMLAttributes<HTMLInputElement> & { onCheckedChange: (checked: boolean) => void }) =>
            React.createElement('input', {
                ...props,
                type: 'checkbox',
                onChange: (event: React.ChangeEvent<HTMLInputElement>) => onCheckedChange(event.target.checked)
            }),
        DialogTitle: box,
        DialogDescription: box,
        Select: () => null,
        SelectTrigger: box,
        SelectContent: box,
        SelectValue: box,
        SelectItem: box
    }
})
it('switches parameter, option and Runtime copy together and falls back for old forms', async () => {
    const container = document.createElement('div')
    const root = createRoot(container)
    const label = { en_US: 'Review', zh_Hans: '审查', zh_Hant: '審查' }
    const description = { en_US: 'Legacy help', zh_Hans: '旧版说明' }
    const option = { en_US: 'Required', zh_Hans: '必选', zh_Hant: '必選' }
    const catalog = projectPipelineCatalogSchema.parse({ canManage: true, items: [], assistants: [] })
    const form = {
        templateRef: 'review@1.0.0',
        description,
        assistantSlots: [],
        runtimeSlots: [{ slot: 'runner', label, description }],
        parameters: []
    }
    const field = {
        key: 'review',
        type: 'multi_choice' as const,
        minItems: 0,
        label,
        description,
        options: [{ value: 'required', label: option }]
    }
    try {
        for (const [locale, name, choice, help, heading] of [
            ['zh-Hant', '審查', '必選', '旧版说明', 'Runtime 執行器'],
            ['zh_Hant', '審查', '必選', '旧版说明', 'Runtime 執行器'],
            ['zh-Hans', '审查', '必选', '旧版说明', 'Runtime 执行器'],
            ['en-US', 'Review', 'Required', 'Legacy help', 'Runtime executors'],
            ['fr-FR', 'Review', 'Required', 'Legacy help', 'Runtime executors']
        ]) {
            const props = { locale, disabled: false, onChange: jest.fn() }
            await act(async () =>
                root.render(
                    React.createElement(
                        React.Fragment,
                        null,
                        React.createElement(ParameterField, { ...props, field, value: ['required'] }),
                        React.createElement(RuntimeConfiguration, { ...props, form, catalog, selections: {} })
                    )
                )
            )
            expect(container.firstElementChild?.textContent).toBe(name + choice + help)
            expect(container.querySelector('input')?.checked).toBe(true)
            expect(container.querySelector('h3')?.textContent).toBe(heading)
            expect(container.querySelector('#runtime-runner')?.textContent).toBe(name)
            expect(container.querySelector('section')?.textContent).toContain(help)
            expect(props.onChange).not.toHaveBeenCalled()
        }
    } finally {
        await act(async () => root.unmount())
    }
})

it('opens only on explicit configuration intent and stays closed after dismissal and rerender', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => undefined)
    jest.mocked(request).mockImplementation(async (_method, args) => ({
        success: true,
        data:
            args && 'actionKey' in args && args.actionKey === 'pipeline-catalog'
                ? { canManage: true, items: [], assistants: [] }
                : { items: [], next: null }
    }))
    const container = document.createElement('div'),
        root = createRoot(container)
    try {
        await act(async () => root.render(React.createElement(PipelineConfiguration, { locale: 'zh-Hans' })))
        expect(container.querySelector('[role=dialog]')).toBeNull()
        await act(async () => container.querySelector<HTMLButtonElement>('button')!.click())
        expect(container.querySelector('[role=dialog]')).not.toBeNull()
        await act(async () =>
            [...container.querySelectorAll('button')].find((button) => button.textContent === '关闭')!.click()
        )
        await act(async () => root.render(React.createElement(PipelineConfiguration, { locale: 'en-US' })))
        expect(container.querySelector('[role=dialog]')).toBeNull()
        expect(
            jest
                .mocked(request)
                .mock.calls.some(([, args]) => args && 'actionKey' in args && args.actionKey === 'pipeline-configure')
        ).toBe(false)
    } finally {
        await act(async () => root.unmount())
        errors.mockRestore()
    }
})
