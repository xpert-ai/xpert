import { CACHE_MANAGER } from '@nestjs/cache-manager'
import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import {
    AGENT_WORKBENCH_SLOT,
    AIPermissionsEnum,
    SecretTokenBindingType,
    UserType,
    XpertTypeEnum,
    type IUser
} from '@xpert-ai/contracts'
import { RequestContext, ViewExtensionProviderRegistry } from '@xpert-ai/plugin-sdk'
import { RequestContext as HostRequestContext } from '../../../../server/src/core/context'
import { ViewHostDefinitionRegistry } from '../../../../server/src/view-extension/host-definition.registry'
import { ViewExtensionCacheService } from '../../../../server/src/view-extension/view-extension.cache.service'
import { ViewExtensionPermissionService } from '../../../../server/src/view-extension/view-extension.permission.service'
import { ViewExtensionService } from '../../../../server/src/view-extension/view-extension.service'
import { ApplicationRuntimeService } from '../../plugin-resource/application-runtime/application-runtime.service'
import { AgentViewHostDefinition } from '../../view-extension/hosts/agent-view-host.definition'
import { XpertProfileIdentityService } from '../profile/index'
import { PublishedXpertAccessService } from '../published-access/index'
import { XpertService } from '../xpert.service'
import { ASSISTANT_AUTHORING_FEATURE } from '../../view-extension/hosts/agent-view-features'
import { AssistantSettingsAccessPolicy } from './settings-access.policy'
import { SETTINGS_PROVIDER } from './settings.constants'
import { AssistantSettingsViewProvider } from './settings.provider'
import { AssistantSettingsService } from './settings.service'

const key = `${SETTINGS_PROVIDER}__settings`

async function setup() {
    const role = { id: 'role', name: 'Assistant editor' }
    const grant = (permission: AIPermissionsEnum) => ({ role, roleId: role.id, permission, enabled: true })
    const edit = grant(AIPermissionsEnum.XPERT_EDIT)
    const user: IUser = {
        id: 'user',
        tenantId: 'tenant',
        type: UserType.USER,
        role: { ...role, rolePermissions: [edit, grant(AIPermissionsEnum.XPERT_VIEW)] }
    }
    for (const context of [RequestContext, HostRequestContext]) {
        jest.spyOn(context, 'currentUser').mockReturnValue(user)
        jest.spyOn(context, 'getOrganizationId').mockReturnValue('org')
    }

    const assistant = {
        id: 'assistant',
        type: XpertTypeEnum.Agent,
        organizationId: 'org',
        tenantId: 'tenant',
        workspaceId: 'workspace',
        active: true
    }
    const published = jest.fn().mockResolvedValue(assistant)
    const author = jest.fn().mockResolvedValue(undefined)
    const cache = new Map<string, unknown>()
    const module = await Test.createTestingModule({
        providers: [
            AgentViewHostDefinition,
            AssistantSettingsAccessPolicy,
            AssistantSettingsViewProvider,
            ViewExtensionService,
            ViewExtensionPermissionService,
            ViewExtensionCacheService,
            { provide: AssistantSettingsService, useValue: {} },
            {
                provide: XpertService,
                useValue: { findOneByIdWithinTenant: async () => assistant, assertCanAuthorById: author }
            },
            { provide: PublishedXpertAccessService, useValue: { getAccessiblePublishedXpert: published } },
            { provide: XpertProfileIdentityService, useValue: { resolve: async () => ({ instanceId: assistant.id }) } },
            { provide: ApplicationRuntimeService, useValue: { resolveInstallation: async () => null } },
            { provide: CACHE_MANAGER, useValue: cache },
            {
                provide: ViewHostDefinitionRegistry,
                inject: [AgentViewHostDefinition],
                useFactory: (host: AgentViewHostDefinition) => ({ get: () => host })
            },
            {
                provide: ViewExtensionProviderRegistry,
                inject: [AssistantSettingsViewProvider],
                useFactory: (provider: AssistantSettingsViewProvider) => ({
                    listEntries: () => [{ providerKey: SETTINGS_PROVIDER, provider }],
                    get: () => provider,
                    getSource: () => ({ kind: 'builtin' })
                })
            }
        ]
    })
        .useMocker(() => ({}))
        .compile()
    const views = module.get(ViewExtensionService)
    const menu = () => views.listSlotViews('agent', assistant.id, AGENT_WORKBENCH_SLOT)
    const open = () => views.getViewManifest('agent', assistant.id, key)
    const provider = module.get(AssistantSettingsViewProvider)
    const host = module.get(AgentViewHostDefinition)
    return { assistant, author, published, edit, menu, open, views, user, provider, host }
}

describe('Assistant settings Workbench discovery and direct access', () => {
    afterEach(() => jest.restoreAllMocks())

    it('opens an unpublished assistant through the settings view only for its current editor', async () => {
        const { open, author, published } = await setup()
        published.mockRejectedValue(new NotFoundException())
        await expect(open()).resolves.toMatchObject({ key })
        expect(author).toHaveBeenCalledWith('assistant', 'workspace')
        author.mockRejectedValue(new ForbiddenException())
        await expect(open()).rejects.toThrow(NotFoundException)
    })

    it('revokes a cached menu entry and direct access while the published Assistant remains runnable', async () => {
        const { author, menu, open, views } = await setup()
        expect(await menu()).toMatchObject([{ key }])
        expect(await open()).toMatchObject({ key })
        expect(author).toHaveBeenCalledWith('assistant', 'workspace')

        author.mockRejectedValue(new ForbiddenException())
        expect(await menu()).toEqual([])
        await expect(open()).rejects.toThrow(NotFoundException)
        await expect(views.getRemoteComponentEntry('agent', 'assistant', key)).rejects.toThrow(NotFoundException)
        await expect(views.getViewData('agent', 'assistant', key, {})).rejects.toThrow(NotFoundException)
        await expect(views.executeAction('agent', 'assistant', key, 'save', {})).rejects.toThrow(NotFoundException)
    })

    it('keeps host features independent of the actor’s authoring permission', async () => {
        const { host, author } = await setup()
        const editor = await host.resolve('assistant')
        author.mockRejectedValue(new ForbiddenException())
        const viewer = await host.resolve('assistant')
        expect(viewer.context.capabilities.features).toContain(ASSISTANT_AUTHORING_FEATURE)
        expect(viewer.context.capabilities.features).not.toContain(SETTINGS_PROVIDER)
        expect(viewer.context.capabilities).toEqual(editor.context.capabilities)
        expect(viewer.context.permissions).not.toContain(AIPermissionsEnum.XPERT_EDIT)
    })

    it('rechecks the grant on cache hits and shows the menu immediately when direct access returns', async () => {
        const { menu, open, user, provider } = await setup()
        const declarations = jest.spyOn(provider, 'getViewManifests')
        const principal = jest.spyOn(RequestContext, 'currentApiPrincipal')
        expect(await menu()).toMatchObject([{ key }])
        expect(await menu()).toMatchObject([{ key }])
        expect(declarations).toHaveBeenCalledTimes(1)
        principal.mockReturnValue({
            ...user,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            resourceScope: { kind: 'assistant', xpertId: 'assistant' },
            grantSource: { kind: 'conversation', conversationId: 'chat', requesterXpertId: 'other' }
        })
        expect(await menu()).toEqual([])
        await expect(open()).rejects.toThrow(NotFoundException)
        principal.mockReturnValue(null)
        expect(await menu()).toMatchObject([{ key }])
        expect(declarations).toHaveBeenCalledTimes(1)
    })

    it('does not carry the same editor’s access over to another Assistant in the same organization', async () => {
        const { assistant, author, menu, open } = await setup()
        author.mockImplementation(async (id: string) => {
            if (id !== 'assistant') throw new ForbiddenException()
        })
        expect(await menu()).toMatchObject([{ key }])
        assistant.id = 'other'
        expect(await menu()).toEqual([])
        await expect(open()).rejects.toThrow(NotFoundException)
        expect(author).toHaveBeenCalledWith('other', 'workspace')
    })

    it('does not grant settings to a viewer without the edit permission', async () => {
        const { author, edit, menu, open } = await setup()
        edit.enabled = false
        expect(await menu()).toEqual([])
        await expect(open()).rejects.toThrow(NotFoundException)
        expect(author).not.toHaveBeenCalled()
    })

    it.each([
        ['missing workspace', { workspaceId: '' }],
        ['inactive Assistant', { active: false }],
        ['another organization', { organizationId: 'other' }],
        ['another tenant', { tenantId: 'other' }]
    ] as const)('ignores declared features after a change to %s', async (_, change) => {
        const { assistant, menu, open } = await setup()
        expect(await menu()).toMatchObject([{ key }])
        Object.assign(assistant, change, {
            features: { [SETTINGS_PROVIDER]: { enabled: true }, [ASSISTANT_AUTHORING_FEATURE]: { enabled: true } }
        })
        expect(await menu()).toEqual([])
        await expect(open()).rejects.toThrow(NotFoundException)
    })
})
