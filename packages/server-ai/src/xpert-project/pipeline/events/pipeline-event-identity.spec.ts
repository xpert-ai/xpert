jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))
import { ForbiddenException } from '@nestjs/common'
import { AssertProjectAssistantAccessCommand } from '../../commands/assert-project-assistant-access.command'
import { randomUUID } from 'node:crypto'
import { Test } from '@nestjs/testing'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import {
    createExecutionIdentity,
    ResolveExecutionIdentityCommand,
    AssertUserXpertGrantQuery
} from '@xpert-ai/server-core'
import { SecretTokenBindingType, type IApiPrincipal } from '@xpert-ai/contracts'
import { PipelineEventIdentity } from './pipeline-event-identity'
import { capturePipelineCallback, pipelineOriginSchema } from './pipeline-origin'

jest.mock('i18next', () => ({ t: (key: string) => key }))
describe('Pipeline consumer identity', () => {
    const projectId = randomUUID()
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    async function fixture() {
        const origin = pipelineOriginSchema.parse({
            userId: actor.userId,
            callback: capturePipelineCallback(null, projectId, actor.userId),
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
        const grant = jest.fn(async (_: object) => true)
        const module = await Test.createTestingModule({
            providers: [
                PipelineEventIdentity,
                { provide: CommandBus, useValue: { execute: resolve } },
                { provide: QueryBus, useValue: { execute: grant } }
            ]
        }).compile()
        return { module, service: module.get(PipelineEventIdentity), origin, resolve, grant }
    }
    it('restores a user only when the launch explicitly recorded a signed-in user', async () => {
        const f = await fixture()
        try {
            expect(f.origin.callback).toEqual({ version: 1, kind: 'user', projectId })
            await f.service.run(actor, f.origin, projectId, async () => {
                expect(RequestContext.currentApiPrincipal()).toBeNull()
                expect(RequestContext.currentUserId()).toBe(actor.userId)
            })
            expect(f.grant).not.toHaveBeenCalled()
            const unbound = { ...f.origin, callback: undefined }
            expect(pipelineOriginSchema.safeParse(unbound).success).toBe(false)
            expect(pipelineOriginSchema.safeParse({ ...unbound, credentialRef: randomUUID() }).success).toBe(false)
            expect(pipelineOriginSchema.safeParse({ ...f.origin, credentialRef: randomUUID() }).success).toBe(false)
            expect(pipelineOriginSchema.safeParse({ userId: actor.userId }).success).toBe(true)
            const task = jest.fn()
            await expect(f.service.run(actor, unbound, projectId, task)).rejects.toMatchObject({
                reason: 'origin_unavailable'
            })
            await expect(f.service.run(actor, f.origin, randomUUID(), task)).rejects.toMatchObject({
                reason: 'origin_unavailable'
            })
            expect(task).not.toHaveBeenCalled()
        } finally {
            await f.module.close()
        }
    })

    function session(xpertId: string): IApiPrincipal {
        return {
            id: actor.userId,
            tenantId: actor.tenantId,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            clientSecretId: randomUUID(),
            resourceScope: { kind: 'assistant', xpertId },
            clientSecretExpiresAt: new Date(Date.now() + 60000),
            grantSource: { kind: 'project', projectId }
        }
    }

    it('captures a matching live delegation only at launch, without storing the session in the grant', () => {
        const id = randomUUID(),
            principal = session(id)
        expect(capturePipelineCallback(principal, projectId, actor.userId)).toEqual({
            version: 1,
            kind: 'assistant',
            projectId,
            audience: id,
            source: { kind: 'project', projectId }
        })
        for (const invalid of [
            { ...principal, principalType: 'api_key' as const },
            { ...principal, clientSecretExpiresAt: new Date(0) },
            { ...principal, id: randomUUID() },
            { ...principal, clientSecretId: null },
            { ...principal, grantSource: null },
            { ...principal, clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT }
        ])
            expect(capturePipelineCallback(invalid, projectId, actor.userId)).toBeUndefined()
        expect(capturePipelineCallback(principal, randomUUID(), actor.userId)).toBeUndefined()
    })

    it('uses the bound audience and checks live rights after session expiry without restoring credentials', async () => {
        const f = await fixture()
        try {
            const principal = session(f.origin.assistant.xpertId)
            const callback = capturePipelineCallback(principal, projectId, actor.userId)
            const origin = pipelineOriginSchema.parse({ ...f.origin, callback })
            principal.clientSecretExpiresAt = new Date(0)
            await f.service.run(actor, origin, projectId, async () => {
                expect(RequestContext.currentApiPrincipal()).toMatchObject({
                    clientSecretId: null,
                    resourceScope: principal.resourceScope,
                    grantSource: principal.grantSource
                })
                expect(RequestContext.currentUserId()).toBe(actor.userId)
            })
            expect(f.grant).toHaveBeenCalledWith(expect.any(AssertUserXpertGrantQuery))
            expect(f.resolve).toHaveBeenCalledWith(
                new AssertProjectAssistantAccessCommand(projectId, f.origin.assistant.xpertId)
            )
            f.grant.mockRejectedValue(new ForbiddenException())
            const task = jest.fn()
            await expect(f.service.run(actor, origin, projectId, task)).rejects.toMatchObject({
                reason: 'grant_unavailable'
            })
            expect(task).not.toHaveBeenCalled()
        } finally {
            await f.module.close()
        }
    })

    it.each(['project', 'source', 'grant', 'actor', 'binding', 'audience'])(
        'does not wake a callback after %s',
        async (kind) => {
            const f = await fixture(),
                task = jest.fn()
            try {
                const callback = capturePipelineCallback(session(f.origin.assistant.xpertId), projectId, actor.userId)
                const origin = pipelineOriginSchema.parse({ ...f.origin, callback })
                if (origin.callback?.kind !== 'assistant') throw new Error('expected assistant grant')
                if (kind === 'project') origin.callback.projectId = randomUUID()
                if (kind === 'source') origin.callback.source = { kind: 'project', projectId: randomUUID() }
                if (kind === 'grant') f.grant.mockRejectedValue(new ForbiddenException())
                if (kind === 'actor') origin.userId = randomUUID()
                if (kind === 'binding') {
                    f.resolve
                        .mockResolvedValueOnce(
                            createExecutionIdentity(
                                { id: actor.userId, tenantId: actor.tenantId, isActive: true },
                                { kind: 'user', ...actor }
                            )
                        )
                        .mockRejectedValueOnce(new ForbiddenException())
                }
                if (kind === 'audience') {
                    origin.callback.audience = randomUUID()
                    f.grant.mockResolvedValue(false)
                }
                await expect(f.service.run(actor, origin, projectId, task)).rejects.toMatchObject({
                    reason: expect.any(String)
                })
                expect(task).not.toHaveBeenCalled()
            } finally {
                await f.module.close()
            }
        }
    )
})
