/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { taskPermissions } from './permissions'
import { RuntimeDetail } from './runtime-detail'
import { request } from './bridge'

jest.mock('./bridge', () => ({ request: jest.fn(), hasViewAction: () => true, canOpenExecution: () => true }))
jest.mock('./view-visibility', () => ({ useViewVisible: () => true, isViewVisible: () => true }))
jest.mock('@xpert-ai/shadcn-ui', () => ({
    Button: ({ children, disabled, onClick }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
        <button disabled={disabled} onClick={onClick}>
            {children}
        </button>
    ),
    Textarea: (props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...props} />,
    Label: (props: React.LabelHTMLAttributes<HTMLLabelElement>) => <label {...props} />,
    Accordion: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
    AccordionItem: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
    AccordionTrigger: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
    AccordionContent: ({ children }: React.PropsWithChildren) => <div>{children}</div>
}))

it.each([true, false])(
    'uses a current decision reference, not a successful exit, to offer acceptance (reference: %s)',
    async (hasReference) => {
        Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
        const detail = {
            id: 'task',
            revision: 3,
            status: 'blocked',
            decisionOptions: hasReference ? [{ implementationExecutionId: 'attempt', decisionRef: 'current-ref' }] : [],
            executions: [
                {
                    id: 'attempt',
                    invocationId: 'invocation',
                    attempt: 1,
                    invocationStatus: 'failed',
                    purpose: { type: 'implementation' },
                    error: 'Usage limit reached',
                    delivery: [{ state: 'received', lastError: null }]
                }
            ]
        }
        const call = jest.mocked(request)
        call.mockReset()
        call.mockImplementation(async (type) =>
            type === 'executeAction' ? { success: true } : { item: detail, version: 'v1' }
        )
        const container = document.createElement('div')
        document.body.appendChild(container)
        const root = createRoot(container)
        try {
            await act(async () =>
                root.render(
                    <RuntimeDetail
                        taskId="task"
                        executionId="attempt"
                        locale="en"
                        permissions={taskPermissions({ canEditPlan: true })}
                        openAttempt={jest.fn()}
                        openConversation={jest.fn()}
                    />
                )
            )
            expect(container.textContent).toContain('Usage limit reached')
            const accept = Array.from(container.querySelectorAll('button')).find(
                (button) => button.textContent === 'Accept task'
            )
            if (!hasReference) {
                expect(accept).toBeUndefined()
                return
            }
            expect(accept?.disabled).toBe(true)
            const rationale = container.querySelector<HTMLTextAreaElement>('#decision-rationale')!
            await act(async () => {
                Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
                    rationale,
                    'Read the delivered files and checked them against the requirements.'
                )
                rationale.dispatchEvent(new Event('input', { bubbles: true }))
            })
            expect(accept?.disabled).toBe(false)
            await act(async () => accept!.click())
            expect(container.textContent).toContain('Decision recorded')
            expect(call).toHaveBeenCalledWith('executeAction', {
                actionKey: 'decide-task-reference',
                input: expect.objectContaining({ decisionRef: 'current-ref', outcome: 'accept', checks: [] })
            })
        } finally {
            await act(async () => root.unmount())
            container.remove()
        }
    }
)
