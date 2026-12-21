/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { request } from '../bridge'
import { PipelineOutputFiles, downloadOutput } from '../pipeline-output-files'
import { texts } from '../i18n'

jest.mock('../bridge', () => ({ request: jest.fn() }))
jest.mock('../view-visibility', () => ({ useViewVisible: () => true }))
jest.mock('@xpert-ai/shadcn-ui', () => ({
    Button: ({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
        <button {...props}>{children}</button>
    )
}))

const call = jest.mocked(request)
afterEach(() => {
    call.mockReset()
    jest.restoreAllMocks()
})

it('offers the first file immediately and keeps the remaining artifacts in their original order', async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
    const host = document.createElement('div')
    const root = createRoot(host)
    call.mockResolvedValueOnce({
        pipelineFiles: [
            { title: 'app.zip', targetId: 'first' },
            { title: 'app.tgz', targetId: 'second' }
        ]
    })
    try {
        await act(async () =>
            root.render(<PipelineOutputFiles taskId="task" executionId="exec" t={texts('zh-Hans')} />)
        )
        expect(call).toHaveBeenCalledWith('requestData', {
            query: {
                parameters: {
                    contractVersion: 2,
                    resource: 'execution-artifacts',
                    taskId: 'task',
                    executionId: 'exec'
                }
            }
        })
        const button = host.querySelector('button')
        expect(button?.getAttribute('aria-label')).toBe('下载 app.zip')
        expect(button?.closest('details')).toBeNull()
        expect(host.querySelector('details button')?.getAttribute('aria-label')).toBe('下载 app.tgz')
        call.mockRejectedValueOnce(new Error('revoked'))
        await act(async () => {
            button?.click()
        })
        expect(call).toHaveBeenLastCalledWith('requestFileAccess', {
            purpose: 'download',
            fileKey: 'pipeline-output',
            targetId: 'first'
        })
        expect(host.querySelector('[role="alert"]')?.textContent).toContain('文件暂不可用')
    } finally {
        await act(async () => root.unmount())
    }
})

it.each([
    { fileName: 'app.zip', url: 'https://example.invalid/download' },
    { fileName: '../app.zip', url: 'data:application/zip;base64,YQ==' },
    { fileName: 'app.zip', url: 'data:application/zip;base64,YQ==', size: 2 }
])('prevents navigation, invalid names and incomplete downloads', async (grant) => {
    const click = jest.spyOn(HTMLAnchorElement.prototype, 'click')
    call.mockResolvedValueOnce(grant)
    await expect(downloadOutput('token', new AbortController().signal)).rejects.toThrow()
    expect(click).not.toHaveBeenCalled()
})
