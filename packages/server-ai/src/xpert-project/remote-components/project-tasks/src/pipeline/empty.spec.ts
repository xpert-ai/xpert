/** @jest-environment jsdom */
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { PipelineEmpty } from './empty'
import { request } from '../bridge'
import { createPipelineConfigurationPreview } from '../../pipeline.preview.mjs'

jest.mock('../bridge', () => ({ request: jest.fn() }))
beforeAll(() => Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }))

let container: HTMLDivElement, root: ReturnType<typeof createRoot>
let canManage: boolean, configured: boolean
const catalog = createPipelineConfigurationPreview()
const actions = () =>
    jest.mocked(request).mock.calls.map(([, args]) => ('actionKey' in args ? args.actionKey : undefined))
beforeEach(() => {
    canManage = configured = true
    jest.mocked(request)
        .mockReset()
        .mockImplementation(async (_method, args) => ({
            success: true,
            data:
                'actionKey' in args && args.actionKey === 'pipeline-catalog'
                    ? { ...catalog, canManage }
                    : {
                          items: configured
                              ? [
                                    {
                                        id: '00000000-0000-4000-8000-000000000001',
                                        revision: 1,
                                        createdAt: '2026-12-04T12:00:00Z',
                                        configuration: catalog.items[0].configuration
                                    }
                                ]
                              : [],
                          next: null
                      }
        }))
    container = document.createElement('div')
    root = createRoot(container)
})
afterEach(async () => {
    await act(async () => root.unmount())
})
const render = (revision = 0, locale = 'zh-Hans') =>
    act(async () => {
        root.render(React.createElement(PipelineEmpty, { locale, revision }))
    })

it('shows a configured workflow preview without inventing running stages', async () => {
    await render()
    expect(container.textContent).toContain('流水线已配置，尚未启动')
    expect(container.textContent).toContain('流程预览')
    expect(container.textContent).toContain(catalog.items[0].configuration.template.title)
    expect(container.textContent).not.toContain('项目尚未配置流水线')
})
it('distinguishes a project without configuration', async () => {
    configured = false
    await render()
    expect(container.textContent).toContain('项目尚未配置流水线')
})
it('does not request management configuration for a reader', async () => {
    canManage = false
    await render()
    expect(container.textContent).toContain('尚无流水线执行记录')
    expect(container.textContent).not.toContain('流程预览')
    expect(actions()).toEqual(['pipeline-catalog'])
})
it('refreshes the preview after configuration changes and removes it when management access is lost', async () => {
    configured = false
    await render()
    configured = true
    await render(1)
    expect(container.textContent).toContain('流水线已配置，尚未启动')
    canManage = false
    await render(2)
    expect(container.textContent).toContain('尚无流水线执行记录')
    expect(container.textContent).not.toContain(catalog.items[0].configuration.template.title)
    expect(actions().filter((action) => action === 'pipeline-configurations')).toHaveLength(2)
})
it('reports a failed configuration request without claiming the project is unconfigured', async () => {
    jest.mocked(request).mockRejectedValueOnce(new Error('Unavailable'))
    await render()
    expect(container.textContent).toContain('暂时无法读取流水线配置')
    expect(container.textContent).not.toContain('项目尚未配置流水线')
    expect(actions()).toEqual(['pipeline-catalog'])
    await render(1)
    expect(container.textContent).toContain('流程预览')
})
it('does not continue a superseded catalog request', async () => {
    let finish: (value: unknown) => void = () => {
        throw new Error('No pending request')
    }
    jest.mocked(request).mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                finish = resolve
            })
    )
    await render()
    canManage = false
    await render(1)
    await act(async () => finish({ success: true, data: { ...catalog, canManage: true } }))
    expect(container.textContent).toContain('尚无流水线执行记录')
    expect(actions()).toEqual(['pipeline-catalog', 'pipeline-catalog'])
})
it('uses the selected language without video-specific instructions', async () => {
    await render(0, 'en-US')
    expect(container.textContent).toContain('Pipeline configured, not started yet')
    expect(container.textContent).toContain('Ask the Assistant to start the configured pipeline')
})
