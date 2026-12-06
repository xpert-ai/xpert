import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { CommandBus } from '@nestjs/cqrs'
import { randomUUID } from 'node:crypto'
import { ArtifactPresentationRegistry, RequestContext } from '@xpert-ai/plugin-sdk'
import { analyticsBindingSchema } from '@xpert-ai/plugin-sdk/analytics'
import {
    AnalyticsRuntimeService,
    ResolveExecutionIdentityCommand,
    createExecutionIdentity,
    runWithExecutionIdentity
} from '@xpert-ai/server-core'
import type { AnalyticsBinding } from '@xpert-ai/contracts'
import { ArtifactTokenSharesService } from './artifact-token-shares.service'
import { ArtifactLink, ArtifactAccessLog, Artifact, ArtifactVersion } from '../entities'
import { ArtifactContentAccess } from '../artifact-content-access'
import { ArtifactsService } from '../artifacts.service'
import { ArtifactTypesService } from '../types/artifact-types.service'
import { digestString, normalizeAccessInput } from '../artifact-utils'

jest.mock('i18next', () => ({ t: (key: string) => key }))

async function fixture(allowDownloads?: boolean) {
    const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
    const artifact = Object.assign(new Artifact(), {
        id: randomUUID(),
        ...actor,
        userId: null,
        projectId: randomUUID(),
        pluginName: 'dashboard',
        resourceType: 'dashboard',
        status: 'active',
        typeBinding: { pluginName: 'dashboard', resourceType: 'dashboard', scopeKey: 'system:global' }
    })
    const version = Object.assign(new ArtifactVersion(), {
        id: randomUUID(),
        artifactId: artifact.id,
        sha256: digestString('version'),
        versionNumber: 1
    })
    const binding: AnalyticsBinding = analyticsBindingSchema.parse({
        id: 'binding',
        source: { kind: 'definition', definitionId: randomUUID(), versionId: randomUUID() },
        providerId: 'file.table',
        operation: 'query',
        contractVersion: 1,
        payload: {},
        parameters: [],
        output: {
            datasetId: 'sales',
            fields: [
                {
                    id: 'value',
                    sourceField: 'value',
                    label: 'Value',
                    logicalType: 'decimal',
                    role: 'measure',
                    nullable: false
                }
            ],
            grain: []
        }
    })
    const token = 'a'.repeat(43)
    const link = Object.assign(new ArtifactLink(), {
        id: randomUUID(),
        ...actor,
        createdById: actor.userId,
        artifactId: artifact.id,
        artifactVersionId: version.id,
        slug: 'token-link-test',
        accessMode: 'token_link',
        status: 'active',
        tokenHash: digestString(token),
        versionMode: 'version',
        allowDownload: false,
        expiresAt: null,
        metadata: {
            tokenShare: {
                schemaVersion: 1,
                issuerId: actor.userId,
                contentHash: version.sha256,
                bindingsHash: digestString(JSON.stringify([{ binding }])),
                operations: ['query']
            }
        }
    })
    const source = {
        definition: {
            presentation: { mode: 'authenticated', allowDownloads },
            tokenSharing: { queryOperations: ['query'] }
        },
        analytics: { resolveBindings: async () => [{ binding }] }
    }
    const restore = jest.fn(async (command: ResolveExecutionIdentityCommand) => {
        expect(command).toBeInstanceOf(ResolveExecutionIdentityCommand)
        return createExecutionIdentity(
            { id: actor.userId, tenantId: actor.tenantId, isActive: true },
            { ...actor, kind: 'user' }
        )
    })
    const authorize = jest.fn(async () => {
        expect(RequestContext.currentUserId()).toBe(actor.userId)
    })
    const sourceAuthorization = jest.fn(async (): Promise<void | { sourceVersion: string }> => {
        await authorize()
    })
    const query = jest.fn(async () => ({ rows: [{ value: 12 }] }))
    const provider = {
        operations: ['query', 'delete'],
        getEntry: async () => ({ html: '<main></main>' }),
        read: jest.fn(async () => ({ title: 'Sales' })),
        query
    }
    const logs = { save: jest.fn(async (value) => value), create: jest.fn((value) => value) }
    const module = await Test.createTestingModule({
        providers: [
            ArtifactTokenSharesService,
            {
                provide: getRepositoryToken(ArtifactLink),
                useValue: {
                    findOneBy: jest.fn(async () =>
                        link.status === 'active'
                            ? Object.assign(new ArtifactLink(), link, { metadata: structuredClone(link.metadata) })
                            : null
                    )
                }
            },
            { provide: getRepositoryToken(ArtifactAccessLog), useValue: logs },
            { provide: DataSource, useValue: {} },
            {
                provide: ArtifactsService,
                useValue: {
                    resolveForManagementAccess: jest.fn(async () => ({
                        artifact,
                        version,
                        buffer: Buffer.from('version')
                    }))
                }
            },
            { provide: ArtifactContentAccess, useValue: { assert: authorize } },
            { provide: ArtifactTypesService, useValue: { provider: () => source } },
            {
                provide: ArtifactPresentationRegistry,
                useValue: {
                    listAllRegistrations: () => [
                        {
                            type: 'dashboard:dashboard',
                            source: { kind: 'plugin', pluginName: 'dashboard', scopeKey: 'system:global' },
                            strategy: provider
                        }
                    ]
                }
            },
            { provide: AnalyticsRuntimeService, useValue: { authorizeTokenSharing: sourceAuthorization } },
            { provide: CommandBus, useValue: { execute: restore } }
        ]
    }).compile()
    const service = module.get(ArtifactTokenSharesService)
    const input = { target: { artifactId: artifact.id, versionId: version.id }, operation: 'query', input: {} }
    return {
        links: module.get(getRepositoryToken(ArtifactLink)),
        service,
        actor,
        artifact,
        version,
        binding,
        source,
        token,
        link,
        restore,
        authorize,
        sourceAuthorization,
        provider,
        query,
        logs,
        input
    }
}

describe('Durable Artifact token query boundaries', () => {
    it.each([true, false, undefined])(
        'applies the registered download policy %s to token presentations',
        async (policy) => {
            const f = await fixture(policy)
            f.provider.read.mockImplementation(async () => ({ title: 'Sales', allowDownloads: true }))

            const result = await f.service.read(f.link.slug, f.token)

            expect(result.allowDownloads).toBe(policy === true)
            expect(result.data).toEqual({ title: 'Sales', allowDownloads: true })
            expect(f.link.allowDownload).toBe(false)
            expect(result.operations).toEqual(['query'])
        }
    )
    it('rechecks the download policy when an existing token is used again', async () => {
        const f = await fixture(true)
        await expect(f.service.read(f.link.slug, f.token)).resolves.toMatchObject({ allowDownloads: true })

        f.source.definition.presentation.allowDownloads = false

        await expect(f.service.read(f.link.slug, f.token)).resolves.toMatchObject({ allowDownloads: false })
    })
    it('does not grant raw artifact downloads when generated downloads are enabled', async () => {
        const f = await fixture(true)
        f.link.allowDownload = true

        await expect(f.service.read(f.link.slug, f.token)).rejects.toThrow()
        expect(f.provider.read).not.toHaveBeenCalled()
    })
    it.each(['before', 'during'])('rejects a connection configuration change %s query execution', async (when) => {
        const f = await fixture()
        f.sourceAuthorization.mockResolvedValue({ sourceVersion: 'connection-v1' })
        const identity = createExecutionIdentity(
            { id: f.actor.userId, tenantId: f.actor.tenantId },
            { ...f.actor, kind: 'user' }
        )
        const approved = await runWithExecutionIdentity(identity, () =>
            f.service.authorizeVersion(f.artifact.id, f.version.id)
        )
        f.link.metadata.tokenShare.bindingsHash = approved.bindingsHash
        await expect(f.service.read(f.link.slug, f.token)).resolves.toBeDefined()
        const change = () => f.sourceAuthorization.mockResolvedValue({ sourceVersion: 'connection-v2' })
        if (when === 'before') change()
        else
            f.query.mockImplementation(async () => {
                change()
                return { rows: [{ value: 99 }] }
            })
        await expect(f.service.query(f.link.slug, f.token, f.input)).rejects.toThrow()
        if (when === 'before') expect(f.query).not.toHaveBeenCalled()
    })
    it('finds project-owned grants without accidentally filtering by the manager user ID', async () => {
        const f = await fixture()
        const identity = createExecutionIdentity(
            { id: f.actor.userId, tenantId: f.actor.tenantId },
            { ...f.actor, kind: 'user' }
        )
        const result = await runWithExecutionIdentity(identity, () => f.service.inspect(f.artifact.id, f.version.id))
        expect(result.link?.id).toBe(f.link.id)
        expect(f.links.findOneBy).toHaveBeenCalledWith({
            artifactId: f.artifact.id,
            tenantId: f.actor.tenantId,
            organizationId: f.actor.organizationId,
            shareKey: 'platform-token-query',
            accessMode: 'token_link',
            status: 'active'
        })
    })
    it('restores the persisted consenting identity and separates it from the bearer visitor', async () => {
        const f = await fixture()
        const result = await f.service.read(f.link.slug, f.token)
        expect(result.operations).toEqual(['query'])
        expect(f.restore).toHaveBeenCalledTimes(2)
        expect(f.provider.read).toHaveBeenCalledWith(
            expect.objectContaining({
                actor: f.actor,
                usage: { kind: 'token-share', linkId: f.link.id, approvedById: f.actor.userId }
            })
        )
        expect(f.logs.save).toHaveBeenCalledWith(
            expect.objectContaining({
                principalUserId: null,
                metadata: { operation: 'read', executionUserId: f.actor.userId, audience: 'token-holder' }
            })
        )
        expect(JSON.stringify(result)).not.toContain(f.token)
    })
    it.each([undefined, '', 'b'.repeat(43), 'a'.repeat(44)])(
        'rejects an absent or wrong bearer before restoring authority',
        async (token) => {
            const f = await fixture()
            await expect(f.service.read(f.link.slug, token)).rejects.toThrow()
            expect(f.restore).not.toHaveBeenCalled()
        }
    )
    it.each([
        'expired',
        'revoked',
        'changed-version',
        'changed-content',
        'changed-binding',
        'changed-issuer',
        'source-denied',
        'issuer-disabled',
        'provider-no-opt-in'
    ])('rejects %s without releasing content', async (kind) => {
        const f = await fixture()
        if (kind === 'expired') f.link.expiresAt = new Date(0)
        if (kind === 'revoked') f.link.status = 'revoked'
        if (kind === 'changed-version') f.link.artifactVersionId = null
        if (kind === 'changed-content') f.version.sha256 = digestString('new version')
        if (kind === 'changed-binding') f.binding.payload = { changed: true }
        if (kind === 'changed-issuer') f.link.createdById = randomUUID()
        if (kind === 'source-denied') f.authorize.mockRejectedValue(new Error('secret connection details'))
        if (kind === 'issuer-disabled') f.restore.mockRejectedValue(new Error('disabled'))
        if (kind === 'provider-no-opt-in') f.source.definition.tokenSharing.queryOperations = []
        await expect(f.service.read(f.link.slug, f.token)).rejects.toThrow()
        expect(f.provider.read).not.toHaveBeenCalled()
    })
    it('requires the approved version and operations, independently of renderer support', async () => {
        const f = await fixture()
        for (const input of [
            { ...f.input, operation: 'delete' },
            { ...f.input, target: { ...f.input.target, versionId: randomUUID() } },
            { ...f.input, target: { ...f.input.target, artifactId: randomUUID() } }
        ]) {
            await expect(f.service.query(f.link.slug, f.token, input)).rejects.toThrow()
        }
        expect(f.query).not.toHaveBeenCalled()
        await expect(f.service.query(f.link.slug, f.token, f.input)).resolves.toEqual({ rows: [{ value: 12 }] })
    })
    it.each(['revocation', 'source-revocation', 'rotation'])(
        'does not release a result after in-flight %s',
        async (kind) => {
            const f = await fixture()
            f.query.mockImplementation(async () => {
                if (kind === 'revocation') f.link.status = 'revoked'
                if (kind === 'source-revocation') f.authorize.mockRejectedValue(new Error('source revoked'))
                if (kind === 'rotation') f.link.tokenHash = digestString('rotated secret')
                return { rows: [{ value: 99 }] }
            })
            await expect(f.service.query(f.link.slug, f.token, f.input)).rejects.toThrow()
        }
    )
    it('does not allow generic link creation or updates to bypass explicit token consent', () => {
        expect(() => normalizeAccessInput({ mode: 'token_link' })).toThrow()
        expect(() => normalizeAccessInput({ mode: 'organization_all' })).not.toThrow()
    })
})
