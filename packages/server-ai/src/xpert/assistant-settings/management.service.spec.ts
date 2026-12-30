import { randomUUID } from 'node:crypto'
import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { CommandBus } from '@nestjs/cqrs'
import {
    AIPermissionsEnum,
    PermissionsEnum,
    SecretTokenBindingType,
    UserType,
    XpertTypeEnum,
    type XpertResolvedViewHostContext
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ApiKeyService, IntegrationService } from '@xpert-ai/server-core'
import { XpertPrincipalService } from '../assistant-principal/index'
import { XpertService } from '../xpert.service'
import { XpertDraftDslDTO } from '../dto'
import { chatAppRevision } from '../chat-app/chat-app-update'
import { draftRevision } from '../shared/draft-revision'
import { AssistantSettingsManagementService, managementRequest } from './management.service'
import { AssistantSettingsViewProvider } from './settings.provider'
import { AssistantSettingsAccessPolicy } from './settings-access.policy'
import { XpertArchiveCommand, XpertDeleteCommand, XpertRestoreArchivedCommand } from '../commands'

describe('signed-in assistant settings management', () => {
    const tenantId = randomUUID(),
        organizationId = randomUUID(),
        id = randomUUID(),
        workspaceId = randomUUID(),
        binding = randomUUID()
    const row = {
        id,
        tenantId,
        organizationId,
        workspaceId,
        updatedAt: new Date(),
        type: XpertTypeEnum.Agent,
        active: true,
        name: 'original',
        slug: 'original',
        publishAt: new Date(),
        app: { enabled: true, public: false },
        api: { disabled: true },
        workspaceDataScope: 'user'
    }
    const revision = draftRevision(row)
    const assistants = { assertCanAuthorById: jest.fn(), findOneByIdWithinTenant: jest.fn(), updateXpert: jest.fn() }
    const principals = { ensurePrincipalUser: jest.fn(), principalForApiKey: jest.fn() }
    const keys = { create: jest.fn(), revoke: jest.fn(), list: jest.fn() }
    const ctx: XpertResolvedViewHostContext = {
        hostType: 'agent',
        hostId: id,
        userId: 'editor',
        organizationId,
        tenantId,
        workspaceId,
        permissions: [AIPermissionsEnum.XPERT_EDIT],
        assistant: { instanceId: id, currentId: id, versionIds: [id], organizationId },
        capabilities: { features: [] },
        slots: []
    }
    let provider: AssistantSettingsViewProvider
    const integrations = {
        getProviders: () => [{ name: 'ding', enterpriseH5: { platform: 'dingtalk' } }],
        availableForUsage: jest.fn()
    }
    const commands = { execute: jest.fn() }
    const channel = {
        op: 'web' as const,
        revision: chatAppRevision(row),
        enabled: true,
        public: true,
        dingtalk: { enabled: true, integrationId: binding }
    }
    let service: AssistantSettingsManagementService
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            providers: [
                AssistantSettingsManagementService,
                AssistantSettingsViewProvider,
                AssistantSettingsAccessPolicy,
                { provide: ApiKeyService, useValue: keys },
                { provide: XpertService, useValue: assistants },
                { provide: XpertPrincipalService, useValue: principals },
                { provide: IntegrationService, useValue: integrations },
                { provide: CommandBus, useValue: commands }
            ]
        })
            .useMocker(() => ({}))
            .compile()
        provider = module.get(AssistantSettingsViewProvider)
        service = module.get(AssistantSettingsManagementService)
    })
    beforeEach(() => {
        jest.clearAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('editor')
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: 'editor', type: UserType.USER })
        jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(null)
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (permission) => permission === AIPermissionsEnum.XPERT_EDIT
        )
        assistants.findOneByIdWithinTenant.mockResolvedValue(row)
        integrations.availableForUsage.mockResolvedValue([
            { id: binding, organizationId, label: 'A', provider: 'ding', options: { private: true } },
            { id: randomUUID(), organizationId: 'other', label: 'B', provider: 'ding' },
            { id: randomUUID(), organizationId, label: 'C', provider: 'other' }
        ])
    })
    afterEach(() => jest.restoreAllMocks())
    it('exposes only bindable same-organization DingTalk choices and checks key administration separately', async () => {
        const result = await service.status(ctx, 'web').then((result) => result.data)
        expect(result).toMatchObject({ bindings: [{ id: binding, label: 'A' }], published: true })
        expect(JSON.stringify(result)).not.toContain('private')
        expect(await service.status(ctx, 'api').then((result) => result.data)).toMatchObject({
            canManageKeys: false,
            enabled: false
        })
        expect(assistants.assertCanAuthorById).toHaveBeenCalledWith(id)
    })
    it('reports the assistant lifecycle state and dispatches archive', async () => {
        expect(await service.status(ctx, 'advanced').then((result) => result.data)).toMatchObject({ archived: false })
        commands.execute.mockResolvedValueOnce({ archived: true, triggerCleanupComplete: true })
        await expect(service.execute(ctx, { op: 'archive' })).resolves.toEqual({
            archived: true,
            triggerCleanupComplete: true
        })
        expect(commands.execute).toHaveBeenCalledWith(new XpertArchiveCommand(id))
    })
    it('allows restoring an archived Assistant and rejects a second archive', async () => {
        assistants.findOneByIdWithinTenant.mockResolvedValueOnce({ ...row, active: false })
        commands.execute.mockResolvedValueOnce({ restored: true })
        await expect(service.execute(ctx, { op: 'restore' })).resolves.toEqual({ restored: true })
        expect(commands.execute).toHaveBeenCalledWith(new XpertRestoreArchivedCommand(id))

        assistants.findOneByIdWithinTenant.mockResolvedValueOnce({ ...row, active: false })
        await expect(service.execute(ctx, { op: 'archive' })).rejects.toBeInstanceOf(ConflictException)
    })
    it('requires the exact assistant name before dispatching permanent deletion', async () => {
        await expect(service.execute(ctx, { op: 'delete', confirmation: 'wrong' })).rejects.toBeInstanceOf(
            BadRequestException
        )
        expect(commands.execute).not.toHaveBeenCalled()
        assistants.findOneByIdWithinTenant.mockResolvedValueOnce({ ...row, title: 'Original assistant' })
        commands.execute.mockResolvedValueOnce({ affected: 1 })
        await expect(service.execute(ctx, { op: 'delete', confirmation: 'Original assistant' })).resolves.toEqual({
            deleted: true
        })
        expect(commands.execute).toHaveBeenCalledWith(new XpertDeleteCommand(id))
    })
    it('keeps permanent deletion available for an archived Assistant', async () => {
        assistants.findOneByIdWithinTenant.mockResolvedValueOnce({ ...row, active: false, title: 'Archived assistant' })
        commands.execute.mockResolvedValueOnce({ affected: 1 })
        await expect(service.execute(ctx, { op: 'delete', confirmation: 'Archived assistant' })).resolves.toEqual({
            deleted: true
        })
        expect(commands.execute).toHaveBeenCalledWith(new XpertDeleteCommand(id))
    })
    it('refuses foreign scopes, non-human identities and revoked authoring', async () => {
        assistants.findOneByIdWithinTenant.mockResolvedValueOnce({ ...row, organizationId: 'other' })
        await expect(service.execute(ctx, channel)).rejects.toBeInstanceOf(ForbiddenException)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValueOnce({ type: UserType.COMMUNICATION })
        await expect(service.execute(ctx, channel)).rejects.toBeInstanceOf(ForbiddenException)
        assistants.assertCanAuthorById.mockRejectedValueOnce(new ForbiddenException())
        await expect(service.execute(ctx, { op: 'export', draft: true })).rejects.toBeInstanceOf(ForbiddenException)
        expect(assistants.updateXpert).not.toHaveBeenCalled()
        expect(commands.execute).not.toHaveBeenCalled()
    })
    it('rejects unknown fields, oversized imports, and invalid operations', () => {
        for (const input of [
            { ...channel, assistantId: id },
            { ...channel, public: 1 },
            { ...channel, publicWorkbenchOnly: 'false' },
            { op: 'import', revision, content: 'x'.repeat(2 * 1024 * 1024 + 1) },
            { op: 'keys', assistantId: id },
            { op: 'revoke', id: 'other' },
            { op: 'preview', url: 'https://example.test' },
            { op: 'duplicate', revision, name: '  ', title: 'copy' }
        ]) {
            expect(managementRequest.safeParse(input).success).toBe(false)
        }
    })
    it('rejects an old web window even when a later save restored the original timestamp', async () => {
        const before = await service.status(ctx, 'web')
        assistants.findOneByIdWithinTenant.mockResolvedValue({
            ...row,
            app: { ...row.app, publicWorkbenchOnly: true }
        })
        await expect(
            service.execute(ctx, {
                ...channel,
                publicWorkbenchOnly: false,
                revision: before.data.revision
            })
        ).rejects.toBeInstanceOf(ConflictException)
        expect(assistants.updateXpert).not.toHaveBeenCalled()
    })
    it('exposes and saves display-only publishing, preserving it when an older web editor changes another field', async () => {
        const input = { ...channel, publicWorkbenchOnly: true }
        expect(managementRequest.safeParse(input).success).toBe(true)
        await service.execute(ctx, input)
        expect(assistants.updateXpert).toHaveBeenCalledWith(
            id,
            {
                app: expect.objectContaining({ public: true, publicWorkbenchOnly: true })
            },
            channel.revision
        )
        const saved = { ...row, app: { ...row.app, public: true, publicWorkbenchOnly: true } }
        assistants.findOneByIdWithinTenant.mockResolvedValue(saved)
        const { data } = await service.status(ctx, 'web')
        expect(data).toMatchObject({ public: true, publicWorkbenchOnly: true })
        await service.execute(ctx, { ...channel, revision: data.revision })
        expect(assistants.updateXpert).toHaveBeenLastCalledWith(
            id,
            {
                app: expect.objectContaining({ publicWorkbenchOnly: true })
            },
            data.revision
        )
    })
    it('writes the selected channel only and provisions its principal through the existing service', async () => {
        await service.execute(ctx, channel)
        expect(assistants.updateXpert).toHaveBeenCalledWith(
            id,
            {
                app: { enabled: true, public: true, channels: { dingtalk: channel.dingtalk } }
            },
            channel.revision
        )
        expect(principals.ensurePrincipalUser).toHaveBeenCalledWith(row)
        await service.execute(ctx, { op: 'api', enabled: false, revision })
        expect(assistants.updateXpert).toHaveBeenLastCalledWith(id, { api: { disabled: true } })
        expect(principals.ensurePrincipalUser).toHaveBeenCalledTimes(1)
    })
    it('rejects unavailable integrations, publication-only actions and stale changes', async () => {
        integrations.availableForUsage.mockResolvedValueOnce([])
        await expect(service.execute(ctx, channel)).rejects.toBeInstanceOf(BadRequestException)
        assistants.findOneByIdWithinTenant.mockResolvedValueOnce({ ...row, publishAt: null })
        await expect(service.execute(ctx, { op: 'export', draft: false })).rejects.toBeInstanceOf(BadRequestException)
        await expect(service.execute(ctx, { ...channel, revision: 'old' })).rejects.toBeInstanceOf(ConflictException)
        expect(assistants.updateXpert).not.toHaveBeenCalled()
    })
    const invoke = (input: Record<string, unknown>) =>
        provider.executeViewAction(ctx, 'settings', 'hostAction', { input })
    it('pins requests to the server context, requires fresh login for effects and keeps the action surface closed', async () => {
        const input = { op: 'preview' }
        await expect(
            provider.getViewData(ctx, 'settings', {
                parameters: { resource: 'management', section: 'api', assistantId: id }
            })
        ).rejects.toBeInstanceOf(BadRequestException)
        for (const request of [
            { input, targetId: id },
            { input, parameters: { id } },
            { input: { ...input, hostId: id } }
        ]) {
            expect(await provider.executeViewAction(ctx, 'settings', 'hostAction', request)).toMatchObject({
                success: false,
                failure: { code: 'invalid' }
            })
        }
        const actor = {
            id: 'editor',
            tenantId,
            principalType: 'client_secret' as const,
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            requestedUserId: 'editor',
            requestedOrganizationId: organizationId,
            clientSecretExpiresAt: new Date(Date.now() + 60000),
            resourceScope: { kind: 'assistant' as const, xpertId: id },
            grantSource: { kind: 'assistant' as const }
        }
        const current = jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(actor)
        const read = () =>
            provider.getViewData(ctx, 'settings', { parameters: { resource: 'management', section: 'advanced' } })
        await expect(read()).resolves.toMatchObject({ item: { data: { slug: row.slug } } })
        for (const op of [channel, input, { op: 'keys' }, { op: 'export', draft: true }])
            expect(await invoke(op)).toMatchObject({ success: false, failure: { code: 'forbidden' } })
        current.mockReturnValue({ ...actor, requestedUserId: 'other' })
        await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
        current.mockReturnValue({ ...actor, clientSecretExpiresAt: new Date(0) })
        await expect(read()).rejects.toBeInstanceOf(ForbiddenException)
        expect(assistants.updateXpert).not.toHaveBeenCalled()
        expect(commands.execute).not.toHaveBeenCalled()
        expect(keys.list).not.toHaveBeenCalled()
    })
    it('checks key permission independently and confines raw values to a clipboard effect', async () => {
        const keyId = randomUUID(),
            token = 'test-only-1234'
        for (const input of [
            { op: 'issue' },
            { op: 'keys' },
            { op: 'copyKey', id: keyId },
            { op: 'revoke', id: keyId }
        ]) {
            expect(await invoke(input)).toMatchObject({ success: false, failure: { code: 'forbidden' } })
        }
        expect(keys.list).not.toHaveBeenCalled()
        expect(keys.revoke).not.toHaveBeenCalled()
        expect(principals.principalForApiKey).not.toHaveBeenCalled()
        jest.spyOn(RequestContext, 'hasPermission').mockImplementation(
            (p) => p === AIPermissionsEnum.XPERT_EDIT || p === PermissionsEnum.CHANGE_ROLES_PERMISSIONS
        )
        keys.list.mockResolvedValue([{ id: keyId, token }])
        const scoped = { resourceScope: { kind: 'assistant', xpertId: id } }
        const list = await invoke({ op: 'keys' })
        expect(list).toEqual({
            success: true,
            data: { effect: 'result', value: { keys: [{ id: keyId, suffix: '1234', expired: false }] } }
        })
        expect(keys.list).toHaveBeenCalledWith(scoped)
        expect(await invoke({ op: 'copyKey', id: keyId })).toEqual({
            success: true,
            data: { effect: 'clipboard', text: token }
        })
        keys.list.mockResolvedValueOnce([{ id: keyId, token, expired: true }])
        expect(await invoke({ op: 'copyKey', id: keyId })).toMatchObject({
            success: false,
            failure: { code: 'forbidden' }
        })
        expect(await invoke({ op: 'copyKey', id: randomUUID() })).toMatchObject({ success: false })
        principals.principalForApiKey.mockResolvedValueOnce({ id: 'editor', type: UserType.USER })
        expect(await invoke({ op: 'issue' })).toMatchObject({ success: false })
        principals.principalForApiKey.mockResolvedValueOnce({ id: 'technical', type: UserType.COMMUNICATION })
        keys.create.mockResolvedValueOnce({ token })
        expect(await invoke({ op: 'issue' })).toEqual({
            success: true,
            data: { effect: 'result', value: { saved: true } }
        })
        expect(keys.create).toHaveBeenCalledWith({ ...scoped, userId: 'technical' })
        await invoke({ op: 'revoke', id: keyId })
        expect(keys.revoke).toHaveBeenCalledWith(scoped, keyId)
    })
    it('derives safe host effects only after authorization, rejecting stale updates', async () => {
        expect(await invoke({ op: 'docs', chinese: true })).toMatchObject({
            data: { effect: 'open', url: 'https://docs.xpertai.cn/zh-Hans/ai/agent/development-api' }
        })
        expect(await invoke({ op: 'preview' })).toMatchObject({
            data: { effect: 'open', url: '/x-chatkit/x/original' }
        })
        assistants.findOneByIdWithinTenant.mockResolvedValueOnce({ ...row, app: { enabled: false } })
        expect(await invoke({ op: 'preview' })).toMatchObject({ success: false, failure: { code: 'invalid' } })
        commands.execute.mockResolvedValueOnce({ team: { title: 'example' } })
        expect(await invoke({ op: 'export', draft: true })).toMatchObject({
            data: { effect: 'download', filename: 'original-draft.yaml', content: expect.stringContaining('example') }
        })
        expect(await invoke({ ...channel, revision: 'a'.repeat(64) })).toMatchObject({
            success: false,
            failure: { code: 'conflict' }
        })
    })
    const content = JSON.stringify({
        team: {
            name: 'external',
            type: 'agent',
            agent: { key: 'a' },
            workspaceId: 'other',
            userId: 'other',
            app: { enabled: true },
            api: { disabled: false },
            title: 'Imported'
        },
        nodes: [{ type: 'agent', key: 'a', entity: { key: 'a', name: 'A' } }],
        connections: [],
        template: { manifest: {} }
    })
    it('normalizes an import, retaining the selected identity, live channels and workspace', async () => {
        await expect(service.execute(ctx, { op: 'import', revision, content: 'team: {}' })).rejects.toBeInstanceOf(
            BadRequestException
        )
        await service.execute(ctx, { op: 'import', revision, content })
        const command = commands.execute.mock.calls[0][0]
        expect(command.options).toEqual({ targetXpertId: id, normalizeCopilotModels: true, expectedRevision: revision })
        expect(command.draft.team).toMatchObject({ name: 'original', title: 'Imported', workspaceId })
        expect(command.draft).not.toHaveProperty('template')
        for (const field of ['userId', 'app', 'api']) expect(command.draft.team).not.toHaveProperty(field)
    })
    it('copies the draft in the current workspace without granting access or publishing', async () => {
        commands.execute
            .mockResolvedValueOnce(
                new XpertDraftDslDTO({
                    team: { name: 'original', type: XpertTypeEnum.Agent, app: { enabled: true } },
                    nodes: [],
                    connections: []
                })
            )
            .mockResolvedValueOnce({ id: 'new' })
        expect(await service.execute(ctx, { op: 'duplicate', revision, name: 'copy', title: 'Clone' })).toEqual({
            id: 'new'
        })
        const command = commands.execute.mock.calls[1][0]
        expect(command.draft.team).toMatchObject({ name: 'copy', title: 'Clone', workspaceId })
        expect(command.draft.team).not.toHaveProperty('app')
        expect(command.options).toEqual({ workspaceDataScope: 'user' })
        expect(assistants.updateXpert).not.toHaveBeenCalled()
    })
})
