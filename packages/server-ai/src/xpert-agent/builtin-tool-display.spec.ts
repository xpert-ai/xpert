import { Logger } from '@nestjs/common'
import type { QueryBus } from '@nestjs/cqrs'
import { Subscriber } from 'rxjs'
import { ToolMessage } from '@langchain/core/messages'
import type { StructuredToolInterface } from '@langchain/core/tools'
import type { IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { createMapStreamEvents } from './agent'
import { toolErrorEvent } from './tool-presentation'
import { readToolDisplay } from './tool-timeline'
import { createFileUnderstandingTools } from '../file-understanding/tools/file-understanding.tools'
import { createUserInputMiddleware } from '../shared/agent/user-input'
import { inheritMiddlewareToolDisplayMetadata } from '../shared/agent/middleware'
import { ClientToolMiddleware } from '../xpert-middleware/client-tool.middleware'
import { RequestUserInputMiddleware } from '../xpert-middleware/request-user-input.middleware'

jest.mock('../shared', () => ({ AgentStateAnnotation: { State: {} }, createTextChunk: jest.fn() }))

function capture(language: string) {
    const next = jest.fn()
    const map = createMapStreamEvents(new Logger(), new Subscriber({ next, error: jest.fn(), complete: jest.fn() }), {
        unmutes: [],
        language
    })
    return { map, history: () => JSON.parse(JSON.stringify(next.mock.lastCall[0].data.data.data)) }
}

describe('built-in tool display events', () => {
    it.each(['zh-Hans', 'en-US'])('persists titles, icons and activity for all parsed-file tools in %s', (language) => {
        const tools = createFileUnderstandingTools({ execute: jest.fn() } as unknown as QueryBus)
        expect(tools).toHaveLength(8)
        for (const tool of tools) {
            const { map, history } = capture(language)
            const metadata = tool.metadata
            const expected = metadata.toolName[language === 'zh-Hans' ? 'zh_Hans' : 'en_US']
            map({ event: 'on_tool_start', name: tool.name, metadata, tags: [], data: { id: tool.name, input: {} } })
            expect(history()).toMatchObject({
                tool: tool.name,
                title: expected,
                icon: metadata.toolIcon,
                status: 'running'
            })
            map({
                event: 'on_tool_end',
                name: tool.name,
                metadata,
                tags: [],
                data: { output: new ToolMessage({ content: '[]', tool_call_id: tool.name }) }
            })
            expect(history()).toMatchObject({
                title: expected,
                icon: metadata.toolIcon,
                status: 'success',
                presentation: { activity: readToolDisplay(metadata.toolDisplay, tool.name)?.activity }
            })

            const failed = capture(language)
            failed.map({
                event: 'on_custom_event',
                name: 'on_tool_error',
                tags: [],
                metadata: {},
                data: toolErrorEvent({ id: 'invalid', name: tool.name, args: {} }, 'Invalid input', tool)
            })
            expect(failed.history()).toMatchObject({ title: expected, icon: metadata.toolIcon, status: 'fail' })
        }
    })

    it('allows an optional operation summary without changing parsed-file visibility', async () => {
        const execute = jest.fn().mockResolvedValue([])
        const tools = createFileUnderstandingTools({ execute } as unknown as QueryBus)
        const list: StructuredToolInterface = tools.find((tool) => tool.name === 'parsed_file_list')!
        await expect(list.invoke({ changeSummary: '查看已上传资料' })).resolves.toBe('[]')
        expect(execute).not.toHaveBeenCalled()
    })

    it.each(['zh-Hans', 'en-US'])(
        'preserves the question title and icon through completion in %s',
        async (language) => {
            const client = new ClientToolMiddleware()
            const strategy = new RequestUserInputMiddleware(client)
            const context: IAgentMiddlewareContext = {
                tenantId: 'tenant',
                userId: 'user',
                tools: new Map(),
                node: {
                    id: 'input',
                    key: 'input',
                    type: WorkflowNodeTypeEnum.MIDDLEWARE,
                    provider: 'RequestUserInputMiddleware'
                },
                runtime: { createModelClient: jest.fn(), wrapWorkflowNodeExecution: jest.fn() }
            }
            const middleware = inheritMiddlewareToolDisplayMetadata(
                await createUserInputMiddleware(client, context),
                strategy.meta
            )
            const tool = middleware.tools![0]
            const { map, history } = capture(language)
            const args = {
                schemaVersion: 1,
                mode: 'blocking',
                purpose: 'clarification',
                title: '确认视频风格',
                fields: [{ id: 'style', type: 'text', label: '风格', required: true }]
            }
            const metadata = { ...tool.metadata, tool_call_id: 'question' }
            map({ event: 'on_tool_start', name: tool.name, metadata, tags: [], data: { input: args } })
            expect(history()).toMatchObject({
                tool: 'request_user_input',
                title: '确认视频风格',
                icon: strategy.meta.icon
            })
            map({
                event: 'on_tool_end',
                name: tool.name,
                metadata,
                tags: [],
                data: { output: new ToolMessage({ content: 'submitted', tool_call_id: 'question' }) }
            })
            expect(history()).toMatchObject({ title: '确认视频风格', icon: strategy.meta.icon, status: 'success' })

            const fallback = capture(language)
            fallback.map({
                event: 'on_custom_event',
                name: 'on_tool_error',
                tags: [],
                metadata: {},
                data: toolErrorEvent({ id: 'invalid', name: tool.name, args: {} }, 'Invalid form', tool)
            })
            expect(fallback.history()).toMatchObject({
                title: language === 'zh-Hans' ? '向用户提问' : 'Ask for user input',
                icon: strategy.meta.icon,
                status: 'fail'
            })
        }
    )
})
