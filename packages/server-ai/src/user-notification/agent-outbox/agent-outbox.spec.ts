import 'reflect-metadata'
import { init } from 'i18next'
import zh from '../../i18n/zh-Hans.json'
import { randomUUID } from 'node:crypto'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { ForbiddenException, Global, Module } from '@nestjs/common'
import { DiscoveryModule } from '@nestjs/core'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { Test, type TestingModule } from '@nestjs/testing'
import { convertToOpenAITool } from '@langchain/core/utils/function_calling'
import { isUserAddableAgentMiddleware, LanguagesEnum, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import {
    AgentMiddlewareRegistry,
    AssistantCapabilityProviderRegistry,
    RequestContextMiddleware,
    StrategyBus
} from '@xpert-ai/plugin-sdk'
import { IntegrationModule } from '@xpert-ai/server-core'
import { DataSource } from 'typeorm'
// Preserve the re-exported module token while supplying domain fixtures via Dependencies.
jest.mock('../../agent-event/agent-event.module', () => ({ AgentEventModule: class AgentEventModule {} }))
import { AgentEventSources } from '../../agent-event/agent-event-sources'
import { EventBindingAccessService } from '../../agent-event/event-binding-access.service'
import { AgentInvocationModule } from '../../agent-invocation/agent-invocation.module'
import { RuntimeMessageAccessService } from '../../handoff/runtime-messaging/runtime-message-access.service'
import { PublishedXpertAccessService } from '../../xpert/published-access/index'
import { AssistantSharingModule } from '../../xpert/sharing/sharing.module'
import { blankAssistantTemplate } from '../../xpert-template/capabilities/blank-assistant-template'
import { parseCapabilityTemplateDraft } from '../../xpert-template/capabilities/template-draft'
import { OutboxCatalog } from './outbox-catalog'
import { OutputStore } from '../output/output-store'
import { OutputPreferences } from '../output/output-preferences'
import { AgentOutputModule } from '../output/output.module'
import { AgentOutboxCapability } from './agent-outbox.capability'
import { AgentOutboxMiddleware } from './agent-outbox.middleware'
import { AGENT_OUTBOX } from './agent-outbox.schema'
import { AgentOutboxService } from './agent-outbox.service'

const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
const context = {
    ...actor,
    xpertId: randomUUID(),
    conversationId: randomUUID(),
    threadId: 'branch-2',
    executionId: randomUUID()
}
const input = { title: 'Report ready', message: 'Open this conversation for the full report.' }
const storeAssistant = jest.fn()
const getAccessiblePublishedXpert = jest.fn()
const getPublishedXpertInTenant = jest.fn()
const isPublishedXpertInFamily = jest.fn()
const conversation = jest.fn()
const project = jest.fn()

@Global()
@Module({
    providers: [
        { provide: DataSource, useValue: {} },
        { provide: OutboxCatalog, useValue: { active: async () => [] } },
        { provide: AgentEventSources, useValue: {} },
        { provide: EventBindingAccessService, useValue: {} },
        { provide: OutputPreferences, useValue: {} },
        { provide: RuntimeMessageAccessService, useValue: {} },
        { provide: OutputStore, useValue: { storeAssistant } },
        {
            provide: PublishedXpertAccessService,
            useValue: {
                getAccessiblePublishedXpert,
                getPublishedXpertInTenant,
                isPublishedXpertInFamily
            }
        }
    ],
    exports: [
        DataSource,
        OutboxCatalog,
        AgentEventSources,
        EventBindingAccessService,
        OutputPreferences,
        OutputStore,
        RuntimeMessageAccessService,
        PublishedXpertAccessService
    ]
})
class Dependencies {}

function run<T>(action: () => Promise<T>, user: object = {}) {
    const req = Object.assign(new IncomingMessage(new Socket()), {
        user: { id: actor.userId, tenantId: actor.tenantId, type: UserType.USER, ...user }
    })
    req.headers['organization-id'] = actor.organizationId
    return new Promise<T>((resolve, reject) =>
        new RequestContextMiddleware().use(req, new ServerResponse(req), () => action().then(resolve, reject))
    )
}

describe('platform Agent Outbox', () => {
    let mod: TestingModule
    let service: AgentOutboxService
    let middleware: AgentOutboxMiddleware
    beforeAll(async () => {
        await init({ lng: 'zh-Hans', resources: { 'zh-Hans': { 'server-ai': zh } } })
        mod = await Test.createTestingModule({
            imports: [DiscoveryModule, AgentOutputModule],
            providers: [StrategyBus, AgentMiddlewareRegistry, AssistantCapabilityProviderRegistry]
        })
            .overrideModule(IntegrationModule)
            .useModule(Dependencies)
            .overrideModule(AgentInvocationModule)
            .useModule(Dependencies)
            .overrideModule(AssistantSharingModule)
            .useModule(Dependencies)
            .compile()
        await mod.init()
        jest.spyOn(mod.get(QueryBus), 'execute').mockImplementation(conversation)
        jest.spyOn(mod.get(CommandBus), 'execute').mockImplementation(project)
        service = mod.get(AgentOutboxService)
        middleware = mod.get(AgentOutboxMiddleware)
    })
    afterAll(async () => {
        await mod?.close()
    })
    beforeEach(() => {
        jest.clearAllMocks()
        getAccessiblePublishedXpert.mockResolvedValue({ id: context.xpertId, title: 'Reports' })
        getPublishedXpertInTenant.mockResolvedValue({ id: context.xpertId, title: 'Reports' })
        isPublishedXpertInFamily.mockResolvedValue(true)
        conversation.mockResolvedValue({ xpertId: context.xpertId })
        storeAssistant.mockResolvedValue({ status: 'queued', messageId: randomUUID() })
    })

    it('discovers the optional capability and composes the callable tool only once', async () => {
        const provider = mod.get(AssistantCapabilityProviderRegistry).get(AGENT_OUTBOX)
        expect(provider).toBeInstanceOf(AgentOutboxCapability)
        expect(provider.availableForBlankAssistant && provider.supportsQuickCreation).toBe(true)
        const template = blankAssistantTemplate([provider])
        const draft = parseCapabilityTemplateDraft(template.export_data)
        expect(provider.isEnabled(draft)).toBe(false)
        const setup = { template, draft, language: LanguagesEnum.English, loadTemplate: jest.fn() }
        await provider.apply(setup)
        await provider.apply(setup)
        expect(draft.connections).toHaveLength(1)
        expect(provider.isEnabled(draft)).toBe(true)
        expect(mod.get(AgentMiddlewareRegistry).get(AGENT_OUTBOX)).toBe(middleware)
        const [tool] = (await middleware.createMiddleware({}, context)).tools
        expect(isUserAddableAgentMiddleware(middleware.meta)).toBe(true)
        expect(middleware.getToolNames()).toEqual([tool.name])
        expect(convertToOpenAITool(tool).function).toMatchObject({
            name: 'send_notification',
            parameters: { type: 'object', required: ['title', 'message'], additionalProperties: false }
        })
    })

    it('uses the trusted runtime and branch and rejects recipient, channel and content overrides', async () => {
        const [tool] = (await middleware.createMiddleware({}, context)).tools
        const config = { metadata: { tool_call_id: 'call-1' } }
        for (const invalid of [
            { userId: randomUUID() },
            { type: '' },
            { type: 'invalid-key' },
            { recipients: [randomUUID()] },
            { channel: 'email' },
            { conversationId: randomUUID() },
            { title: ' ' },
            { message: 'a'.repeat(141) },
            { title: 'Header\nmore' }
        ])
            await expect(run(() => tool.invoke({ ...input, ...invalid }, config))).rejects.toThrow()
        const unavailable = JSON.parse(await run(() => tool.invoke({ ...input, type: 'undeclared' }, config)))
        expect(unavailable).toMatchObject({ status: 'rejected', applied: false, code: 404 })
        expect(storeAssistant).not.toHaveBeenCalled()
        expect(
            JSON.parse(await run(() => tool.invoke({ ...input, changeSummary: 'Send a reminder' }, config)))
        ).toMatchObject({ status: 'queued' })
        expect(storeAssistant).toHaveBeenCalledWith(
            actor,
            {
                ...input,
                assistantId: context.xpertId,
                conversationId: context.conversationId,
                threadId: context.threadId,
                projectId: null
            },
            expect.stringMatching(/^[0-9a-f]{64}$/),
            context.executionId
        )
        expect(conversation).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({
                    id: context.conversationId,
                    threadId: context.threadId,
                    purpose: 'private',
                    createdById: actor.userId,
                    tenantId: actor.tenantId,
                    organizationId: actor.organizationId
                }),
                operation: 'contribute'
            })
        )
    })

    it('uses a LangChain call identifier when the runner passes the tool call directly', async () => {
        const [tool] = (await middleware.createMiddleware({}, context)).tools
        const result = await run(() =>
            tool.invoke({ type: 'tool_call', id: 'real-call', name: tool.name, args: input })
        )
        expect(result).toMatchObject({ tool_call_id: 'real-call', content: expect.stringContaining('queued') })
        await run(() => service.send(context, input, 'real-call'))
        expect(storeAssistant.mock.calls[0]).toEqual(storeAssistant.mock.calls[1])
    })

    it('reports a rejected operation before storage when the conversation is inaccessible', async () => {
        const [tool] = (await middleware.createMiddleware({}, context)).tools
        conversation.mockRejectedValueOnce(new ForbiddenException())
        const result = await run(() => tool.invoke(input, { metadata: { tool_call_id: 'denied' } }))
        expect(JSON.parse(result)).toEqual({
            status: 'rejected',
            code: 403,
            applied: false,
            reason: zh.Notification.OutboxDenied
        })
        expect(storeAssistant).not.toHaveBeenCalled()
    })

    it('denies technical users, a stale actor, mismatched grants, missing call identity and unrelated conversations', async () => {
        const delegated = { principalType: 'client_secret', clientSecretBindingType: SecretTokenBindingType.USER_XPERT }
        const send = () => service.send(context, input, 'call')
        for (const user of [
            { type: UserType.COMMUNICATION },
            { id: randomUUID() },
            { tenantId: randomUUID() },
            { principalType: 'api_key' },
            { ...delegated, resourceScope: { kind: 'assistant', xpertId: randomUUID() } }
        ])
            await expect(run(send, user)).rejects.toMatchObject({ status: 403 })
        await expect(
            run(() => service.send({ ...context, organizationId: randomUUID() }, input, 'call'))
        ).rejects.toMatchObject({ status: 403 })
        await expect(run(() => service.send(context, input, ''))).rejects.toMatchObject({ status: 404 })
        isPublishedXpertInFamily.mockResolvedValueOnce(false)
        await expect(run(send)).rejects.toMatchObject({ status: 403 })
        expect(storeAssistant).not.toHaveBeenCalled()
        await expect(
            run(send, { ...delegated, resourceScope: { kind: 'assistant', xpertId: context.xpertId } })
        ).resolves.toMatchObject({ status: 'queued' })
    })

    it('rechecks current project rights and never falls back to a catalog grant', async () => {
        const projectId = randomUUID()
        const send = () => run(() => service.send({ ...context, projectId }, input, 'call'))
        project.mockRejectedValueOnce(new ForbiddenException())
        await expect(send()).rejects.toMatchObject({ status: 403 })
        expect(storeAssistant).not.toHaveBeenCalled()
        await send()
        expect(project).toHaveBeenCalledWith(expect.objectContaining({ projectId, assistantId: context.xpertId }))
        expect(getAccessiblePublishedXpert).not.toHaveBeenCalled()
        expect(getPublishedXpertInTenant).toHaveBeenCalledWith(context.xpertId)
        expect(conversation).toHaveBeenCalledWith(
            expect.objectContaining({ where: expect.objectContaining({ projectId }) })
        )
    })

    it('returns an uncertain result without retrying or exposing storage diagnostics', async () => {
        const [tool] = (await middleware.createMiddleware({}, context)).tools
        storeAssistant.mockRejectedValueOnce(new Error('private SQL diagnostic'))
        const result = await run(() => tool.invoke(input, { metadata: { tool_call_id: 'call' } }))
        expect(JSON.parse(result)).toMatchObject({
            status: 'unknown',
            applied: null,
            reason: zh.Notification.OutboxUnconfirmed
        })
        expect(result).not.toContain('private SQL diagnostic')
        expect(storeAssistant).toHaveBeenCalledTimes(1)
    })
})
