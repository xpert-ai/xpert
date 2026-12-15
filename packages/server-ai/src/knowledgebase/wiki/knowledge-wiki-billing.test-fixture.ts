import { AIMessage } from '@langchain/core/messages'
import {
    AiModelTypeEnum,
    ModelAccessChannelEnum,
    ModelAccessOwnershipScopeEnum,
    ModelAccessSourceEnum
} from '@xpert-ai/contracts'
import { DataSource, EntityManager } from 'typeorm'
import { KnowledgeWikiJob, KnowledgeWikiModelInvocation } from './entities'
import { KnowledgeWikiInvocationBudgetService } from './knowledge-wiki-invocation-budget.service'
import { KnowledgeWikiModelInvocationService } from './knowledge-wiki-model-invocation.service'

export function wikiRecord() {
    return {
        tenantId: 'tenant-1',
        organizationId: 'org-1',
        userId: 'billing-user',
        requestId: 'sdk-id',
        recordedAt: new Date('2026-12-01T12:00:00Z'),
        model: 'qwen',
        modelType: AiModelTypeEnum.LLM,
        source: {
            id: 'copilot-1',
            organizationId: null,
            tokenBalance: 10000,
            modelProvider: { id: 'provider', providerName: 'vendor' }
        },
        modelAccess: {
            allowed: true,
            billableUserId: 'billing-user',
            copilotId: 'copilot-1',
            copilotModelId: 'qwen',
            provider: 'vendor',
            modelType: AiModelTypeEnum.LLM,
            multiplier: 1,
            channel: ModelAccessChannelEnum.Xpert,
            accessSource: ModelAccessSourceEnum.Plan,
            scope: ModelAccessOwnershipScopeEnum.Tenant,
            entitlement: { membershipPeriodId: 'original-period' }
        },
        copilotId: 'copilot-1',
        promptTokens: 10,
        completionTokens: 5,
        tokenUsed: 15,
        currency: 'CNY',
        priceUsed: 0.012,
        pricingStatus: 'priced' as const,
        priceAuthority: 'provider' as const
    }
}

export function createHarness(spendEnvelope?: KnowledgeWikiJob['spendEnvelope']) {
    const invocations: KnowledgeWikiModelInvocation[] = []
    const invocationRepository = {
        findOne: jest.fn(({ where }) =>
            Promise.resolve(invocations.find((item) => item['requestId'] === where.requestId) ?? null)
        ),
        find: jest.fn(async () => invocations),
        create: jest.fn((input: Partial<KnowledgeWikiModelInvocation>) =>
            Object.assign(new KnowledgeWikiModelInvocation(), input)
        ),
        save: jest.fn(async (invocation: KnowledgeWikiModelInvocation) => {
            invocation.id ??= `invocation-${invocations.length + 1}`
            const index = invocations.findIndex((item) => item.id === invocation.id)
            if (index < 0) invocations.push(invocation)
            else invocations[index] = invocation
            return invocation
        }),
        update: jest.fn(async (where: { id: string; status: string }, patch: Partial<KnowledgeWikiModelInvocation>) => {
            const item = invocations.find((item) => item.id === where.id && item.status === where.status)
            if (!item) return { affected: 0 }
            Object.assign(item, patch)
            return { affected: 1 }
        })
    }
    const root = Object.assign(new KnowledgeWikiJob(), job, { spendEnvelope })
    const jobs = { findOne: jest.fn(async () => root) }
    const manager = {
        getRepository: (entity: object) => (entity === KnowledgeWikiJob ? jobs : invocationRepository)
    }
    let transactionTail = Promise.resolve()
    const dataSource = {
        transaction: (work: (manager: EntityManager) => Promise<KnowledgeWikiModelInvocation>) => {
            const result = transactionTail.then(() => work(manager as unknown as EntityManager))
            transactionTail = result.then(
                () => undefined,
                () => undefined
            )
            return result
        }
    }
    const budget = new KnowledgeWikiInvocationBudgetService(dataSource as unknown as DataSource)
    const invoke = jest.fn().mockImplementation(async () => ({
        pages: [
            {
                schemaVersion: 1,
                pageType: 'entity',
                identity: {
                    kind: 'entity',
                    entityType: 'product',
                    description: 'An AI platform.',
                    scope: null,
                    identifiers: []
                },
                canonicalName: 'Xpert',
                aliases: [],
                summary: 'An AI platform.',
                facts: [{ text: 'Xpert is an AI platform.', sourceChunkIds: ['chunk-1'] }],
                suggestedLinks: []
            }
        ]
    }))
    const withStructuredOutput = jest.fn(() => ({ invoke }))
    const textInvoke = jest.fn().mockResolvedValue(new AIMessage('SUMMARY: Summary\n\n# Page\n\nBody.'))
    const modelRuntime = {
        createModelClient: jest.fn().mockImplementation(async (_model, options) => {
            options.captureTokenRecord(wikiRecord())
            return {
                withStructuredOutput,
                invoke: textInvoke
            }
        })
    }
    const commandBus = { execute: jest.fn().mockResolvedValue('completed') }
    const service = new KnowledgeWikiModelInvocationService(
        invocationRepository as never,
        modelRuntime as never,
        commandBus as never,
        budget
    )
    return {
        service,
        invocations,
        invocationRepository,
        modelRuntime,
        commandBus,
        invoke,
        textInvoke,
        jobs,
        withStructuredOutput
    }
}

export const job = {
    id: 'job-1',
    generationAttempt: 0,
    billingPrincipalId: 'billing-user'
}
export const knowledgebase = {
    id: 'kb-1',
    tenantId: 'tenant-1',
    organizationId: 'org-1',
    wikiConfig: {
        enabled: true,
        extractionGranularity: 'standard',
        contentGenerationRequirements: '',
        extractionFocus: ''
    },
    wikiModel: {
        id: 'model-1',
        copilotId: 'copilot-1',
        model: 'qwen',
        modelType: AiModelTypeEnum.LLM
    }
}
