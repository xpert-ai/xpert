jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    createExecutionIdentity,
    ResolveExecutionIdentityCommand,
    AssertUserXpertGrantQuery
} from '@xpert-ai/server-core'
import { SecretTokenBindingType } from '@xpert-ai/contracts'
import { PipelineEventIdentity } from './pipeline-event-identity'
import { pipelineOriginSchema } from './pipeline-origin'

jest.mock('i18next', () => ({ t: (key: string) => key }))
describe('Pipeline consumer identity', () => {
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    async function fixture() {
        const origin = pipelineOriginSchema.parse({
            userId: actor.userId,
            credentialRef: randomUUID(),
            assistant: {
                xpertId: randomUUID(),
                conversationId: randomUUID(),
                threadId: randomUUID(),
                executionId: randomUUID(),
                agentKey: 'entry',
                startedAt: new Date().toISOString()
            }
        })
        const resolve = jest.fn(async (_: ResolveExecutionIdentityCommand) =>
            createExecutionIdentity(
                { id: actor.userId, tenantId: actor.tenantId, isActive: true },
                { kind: 'user', ...actor }
            )
        )
        const credential = jest.fn(async () => ({
            id: origin.credentialRef,
            entityId: origin.assistant.xpertId,
            grantSource: null,
            validUntil: new Date(Date.now() + 60000)
        }))
        const grant = jest.fn(async (_: object) => true)
        const module = await Test.createTestingModule({
            providers: [
                PipelineEventIdentity,
                { provide: DataSource, useValue: { getRepository: () => ({ findOne: credential }) } },
                { provide: CommandBus, useValue: { execute: resolve } },
                { provide: QueryBus, useValue: { execute: grant } }
            ]
        }).compile()
        return { module, service: module.get(PipelineEventIdentity), origin, resolve, credential, grant }
    }
    it('restores the live actor and delegated audience on every delivery without reading credentials', async () => {
        const f = await fixture()
        try {
            for (let i = 0; i < 2; i++)
                await f.service.run(actor, f.origin, async () => {
                    expect(RequestContext.currentUserId()).toBe(actor.userId)
                    expect(RequestContext.currentApiPrincipal()).toMatchObject({
                        clientSecretId: f.origin.credentialRef,
                        resourceScope: { kind: 'assistant', xpertId: f.origin.assistant.xpertId }
                    })
                })
            expect(f.resolve).toHaveBeenCalledTimes(2)
            expect(f.credential).toHaveBeenCalledWith({
                where: {
                    id: f.origin.credentialRef,
                    tenantId: actor.tenantId,
                    organizationId: actor.organizationId,
                    createdById: actor.userId,
                    type: SecretTokenBindingType.USER_XPERT,
                    validUntil: expect.any(Object)
                },
                select: { id: true, entityId: true, grantSource: true, validUntil: true }
            })
            expect(f.grant).toHaveBeenCalledWith(expect.any(AssertUserXpertGrantQuery))
        } finally {
            await f.module.close()
        }
    })
    it.each(['actor', 'credential', 'grant', 'audience'])('does not execute with revoked %s', async (kind) => {
        const f = await fixture(),
            task = jest.fn()
        try {
            if (kind === 'actor') f.resolve.mockRejectedValue(new Error('actor_revoked'))
            if (kind === 'credential') f.credential.mockResolvedValue(null)
            if (kind === 'grant') f.grant.mockRejectedValue(new Error('grant_revoked'))
            if (kind === 'audience') {
                f.origin.assistant.xpertId = randomUUID()
                f.grant.mockResolvedValue(false)
            }
            // Credential fixture captures the authorized audience before the caller changes it.
            if (kind === 'audience')
                f.credential.mockResolvedValue({
                    id: f.origin.credentialRef,
                    entityId: randomUUID(),
                    grantSource: null,
                    validUntil: new Date()
                })
            await expect(f.service.run(actor, f.origin, task)).rejects.toThrow()
            expect(task).not.toHaveBeenCalled()
        } finally {
            await f.module.close()
        }
    })
})
