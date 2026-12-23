import { ApplicationManagementService } from '../../plugin-resource/application-management/application-management.service'
import {
    managementTargetSchema,
    confirmResetSchema
} from '../../plugin-resource/application-management/application-management.schema'
import { ApplicationTeamService, teamActions } from './application-team.service'
import { AIPermissionsEnum } from '@xpert-ai/contracts'
import { ApplicationModelSetupService } from '../../plugin-resource/application-setup/application-model-setup.service'
import { modelSetupSchema } from '../../plugin-resource/application-setup/application-model-setup.schema'
import { ConflictException, ForbiddenException } from '@nestjs/common'
import { t } from 'i18next'
import { QueryBus } from '@nestjs/cqrs'
import { AIModelGetIconQuery } from '../../ai-model/queries/get-model-icon.query'
import { getConfig } from '@xpert-ai/server-config'
import { type IXpertViewExtensionProvider, RequestContext, ViewExtensionProvider } from '@xpert-ai/plugin-sdk'
import {
    applicationNotificationSettingsSchema,
    getPluginApplicationScopes,
    type PluginApplicationPreflight,
    type XpertExtensionViewManifest,
    type XpertResolvedViewHostContext,
    type XpertViewActionRequest
} from '@xpert-ai/contracts'
import { XpertTemplateService } from '../../xpert-template/xpert-template.service'
import { catalogThumbnail } from '../../shared/catalog-thumbnail'
import { PluginApplicationService } from '../../plugin-resource/application/plugin-application.service'
import { applicationCard } from '../../plugin-resource/application/application-card'
import { applicationUpdateSchema } from '../../plugin-resource/application-update/application-update.schema'
import { applicationDetailQuerySchema } from '../../plugin-resource/application/application-scope.schema'
import {
    applicationInitializeSchema,
    invalidApplicationInitializeRequest
} from '../../plugin-resource/application-toolsets/application-initialize.schema'
import {
    applicationSetupSchema,
    applicationBindConnectorSchema
} from '../../plugin-resource/application-setup/application-setup.schema'
import { saveOrganizationSettingsSchema } from '../../plugin-resource/application-setup/organization-settings.schema'
import { OrganizationSettingsService } from '../../plugin-resource/application-setup/organization-settings.service'
import { ApplicationNotificationsService } from '../../plugin-resource/application-setup/application-notifications.service'
import { builtinRemoteEntry } from '../../view-extension/builtin-remote-entry'
import { OnboardingApplicationCatalogService } from '../applications/onboarding-application-catalog.service'
import { setupApplicationNotifications } from '../applications/application-setup.schema'
import {
    onboardingRevisionSchema,
    saveOrganizationOnboardingSchema
} from '../organization/organization-onboarding.schema'
import { OrganizationOnboardingService } from '../organization/organization-onboarding.service'
import { applicationProvider, applicationSlot, parseInput } from './application-view.schema'
import { z } from 'zod/v3'
import { ApplicationRoleSharingService } from '../../plugin-resource/role-sharing/role-sharing.service'
import {
    initializeWithSharing,
    roleSharingQuery,
    recipientSearchQuery
} from '../../plugin-resource/role-sharing/role-sharing.schema'

const lifecycle = ['management', 'reset-preview', 'reset']
const releases = ['update-progress', 'update', ...lifecycle]
const common = [
    'cover',
    'detail',
    'initialize',
    'role-sharing',
    'share-users',
    'share-groups',
    'initialize-with-sharing',
    'prepare-connector',
    'bind-connector',
    'discard',
    'settings',
    'model-setup',
    'notifications',
    'save-settings',
    'save-notifications'
]
const onboarding = ['ensure-plugin', 'progress', 'defer', 'complete']
const notificationsInput = applicationSetupSchema
    .innerType()
    .extend({ notifications: applicationNotificationSettingsSchema })
    .strict()
const title = { en_US: 'Applications', zh_Hans: '应用' }

@ViewExtensionProvider(applicationProvider)
export class ApplicationViewProvider implements IXpertViewExtensionProvider {
    constructor(
        private readonly catalog: OnboardingApplicationCatalogService,
        private readonly applications: PluginApplicationService,
        private readonly onboarding: OrganizationOnboardingService,
        private readonly settings: OrganizationSettingsService,
        private readonly models: ApplicationModelSetupService,
        private readonly notifications: ApplicationNotificationsService,
        private readonly templates: XpertTemplateService,
        private readonly queries: QueryBus,
        private readonly sharing: ApplicationRoleSharingService,
        private readonly team: ApplicationTeamService,
        private readonly management: ApplicationManagementService
    ) {}

    supports(context: XpertResolvedViewHostContext) {
        return (
            context.hostType === 'organization' &&
            !RequestContext.currentApiPrincipal() &&
            !!context.userId &&
            context.userId === RequestContext.currentUserId() &&
            context.tenantId === RequestContext.currentTenantId() &&
            context.hostId === context.organizationId &&
            context.organizationId === RequestContext.getOrganizationId()
        )
    }

    getViewManifests(context: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
        if (!this.supports(context) || slot !== applicationSlot) return []
        const modes =
            getConfig().appPlatform || !RequestContext.hasPermission(AIPermissionsEnum.APPLICATION_INSTALL)
                ? (['discover'] as const)
                : (['setup', 'discover'] as const)
        return modes.map((key) => this.manifest(key))
    }

    private manifest(key: 'setup' | 'discover' | 'system' | 'single'): XpertExtensionViewManifest {
        const actions =
            key === 'setup'
                ? onboarding
                : key === 'system'
                  ? ['ensure-plugin']
                  : key === 'discover'
                    ? ['overview', ...releases]
                    : releases
        return {
            key,
            title,
            slot: applicationSlot,
            hostType: key === 'system' || key === 'single' ? key : 'organization',
            source: { provider: applicationProvider },
            view: {
                type: 'remote_component',
                runtime: 'react',
                protocolVersion: 1,
                component: { isolation: 'iframe', entry: 'application-management' },
                dataSource: { mode: 'platform' }
            },
            dataSource: { mode: 'platform', cache: { enabled: false } },
            clientCommands: [
                'changed',
                'open',
                'finished',
                'models',
                'advanced',
                'count',
                'busy',
                ...(key === 'discover' ? [] : ['integrations']),
                ...(key === 'system' ? ['restart'] : [])
            ].map((key) => ({ key })),
            actions: [
                ...(key === 'system' ? [] : teamActions),
                ...(RequestContext.hasPermission(AIPermissionsEnum.APPLICATION_INSTALL)
                    ? [...common, ...actions]
                    : ['cover'])
            ].map((action) => ({
                key: action,
                label: { en_US: action },
                actionType: 'invoke'
            }))
        }
    }

    // Embedded hosts use fixed controllers. Their actions must not be addressable through a generic View key.
    embeddedManifest(mode: 'system' | 'single') {
        return { ...this.manifest(mode), key: applicationProvider + '__' + mode }
    }

    async systemDirectory() {
        return { items: await this.setupCards(await this.catalog.catalog({ setup: true })) }
    }

    async embeddedAction(mode: 'system' | 'single', action: string, input: unknown) {
        if (!this.manifest(mode).actions?.some((item) => item.key === action)) throw new ForbiddenException()
        return { success: true, data: await this.run(mode === 'system', action, input) }
    }

    getRemoteComponentEntry() {
        return builtinRemoteEntry(__dirname, 'application-management', 'Xpert')
    }

    private async withPortraits<T extends { application: { id: string }; assistantTemplateIds?: string[] }>(
        cards: T[]
    ) {
        const ids = [...new Set(cards.flatMap((item) => item.assistantTemplateIds ?? []).filter(Boolean))]
        if (!ids.length) return cards
        // The requested keys come only from visible application definitions. Never send template bodies to the frame.
        const avatars = await this.templates.getPluginAvatars(ids, RequestContext.getLanguageCode()).catch(() => null)
        const thumbnails = new Map<string, string>()
        await Promise.all(
            ids.map(async (id) => {
                const url = avatars?.get(id)?.url
                if (!url) return
                const thumbnail = await catalogThumbnail(url, 80)
                if (thumbnail) thumbnails.set(id, thumbnail)
            })
        )
        return cards.map(({ assistantTemplateIds, ...card }) => ({
            ...card,
            assistantAvatars: assistantTemplateIds?.map((id) => thumbnails.get(id) ?? null)
        }))
    }

    // Sandboxed views cannot fetch local HTTP assets. Resolve only providers from the authorized
    // preflight and send a single thumbnail per provider, even for large catalogs.
    private async providerIcons(preflight: PluginApplicationPreflight) {
        const { primaryModels, embeddingModels, visionModels, speechToTextModels } = preflight
        const sources = new Map<string, string>()
        for (const models of [primaryModels, embeddingModels, visionModels, speechToTextModels]) {
            for (const { provider } of models ?? []) {
                if (provider?.iconUrl) sources.set(provider.id, provider.iconUrl)
            }
        }
        const icons = new Map<string, string>()
        await Promise.all(
            [...sources].map(async ([id, source]) => {
                if (/^data:image\//i.test(source)) {
                    const thumbnail = await catalogThumbnail(source, 48)
                    if (thumbnail) icons.set(id, thumbnail)
                    return
                }
                const kind = source.includes('/icon_large/') ? 'icon_large' : 'icon_small'
                const locale = source.includes('/zh_Hans') ? 'zh_Hans' : 'en_US'
                const image = await this.queries
                    .execute<AIModelGetIconQuery, [Buffer, string]>(new AIModelGetIconQuery(id, kind, locale))
                    .catch(() => null)
                if (!image?.[0] || !image[1]?.startsWith('image/')) return
                const thumbnail = await catalogThumbnail(`data:${image[1]};base64,${image[0].toString('base64')}`, 48)
                if (thumbnail) icons.set(id, thumbnail)
            })
        )
        return Object.fromEntries(icons)
    }

    async getViewData(context: XpertResolvedViewHostContext, key: string) {
        if (!this.supports(context)) throw new ForbiddenException()
        if (key === 'discover') {
            const cards = await this.applications.getCards({ withMembers: true })
            return { items: await this.withPortraits(cards.map((card) => ({ ...card, availability: 'available' }))) }
        }
        if (
            key !== 'setup' ||
            getConfig().appPlatform ||
            !RequestContext.hasPermission(AIPermissionsEnum.APPLICATION_INSTALL)
        )
            throw new ForbiddenException()
        const [items, summary] = await Promise.all([
            this.catalog.catalog({ setup: true }),
            this.onboarding.applicationContext()
        ])
        return { items: await this.setupCards(items), summary }
    }

    private setupCards(items: Awaited<ReturnType<OnboardingApplicationCatalogService['catalog']>>) {
        return this.withPortraits(
            items.map(({ application: item, availability, errorMessage, dependenciesMissing, ...identity }) => ({
                ...(item
                    ? applicationCard(item.application, true)
                    : { application: { ...identity, scope: 'organization', config: { scope: 'organization' } } }),
                marketplace: item?.marketplace,
                status: item?.status,
                availability,
                errorMessage,
                dependenciesMissing
            }))
        )
    }

    async executeViewAction(
        context: XpertResolvedViewHostContext,
        key: string,
        action: string,
        request: XpertViewActionRequest
    ) {
        if (!this.supports(context) || !['setup', 'discover'].includes(key)) throw new ForbiddenException()
        const setup = key === 'setup'
        if (
            (setup && getConfig().appPlatform) ||
            (!RequestContext.hasPermission(AIPermissionsEnum.APPLICATION_INSTALL) &&
                (setup || (!teamActions.includes(action) && action !== 'cover')))
        )
            throw new ForbiddenException()
        if (action === 'overview') {
            if (setup) throw new ForbiddenException()
            const query = parseInput(applicationDetailQuerySchema, request.input)
            if (!query.installationScope) throw invalidApplicationInitializeRequest()
            return { success: true, data: await this.applications.getOverview(query) }
        }
        if (
            !teamActions.includes(action) &&
            !common.includes(action) &&
            !onboarding.includes(action) &&
            !releases.includes(action)
        )
            throw invalidApplicationInitializeRequest()
        if (
            (setup && (getConfig().appPlatform || releases.includes(action))) ||
            (!setup && onboarding.includes(action))
        )
            throw new ForbiddenException()
        return { success: true, data: await this.run(setup, action, request.input) }
    }

    private async run(setup: boolean, action: string, input: unknown) {
        if (teamActions.includes(action)) return this.team.run(action, input)
        if (action === 'progress')
            return this.onboarding.saveApplications(parseInput(saveOrganizationOnboardingSchema, input))
        if (action === 'complete')
            return this.onboarding.completeApplications(parseInput(onboardingRevisionSchema, input).revision)
        if (action === 'defer') {
            parseInput(z.object({}).strict(), input)
            await this.onboarding.defer('applications', true)
            return null
        }
        const submission = action === 'initialize-with-sharing' ? parseInput(initializeWithSharing, input) : undefined
        const target = submission?.initialization ?? parseInput(applicationDetailQuerySchema.strip(), input)
        const { pluginName, appName, installationScope } = target
        if (lifecycle.includes(action) && (setup || installationScope !== 'organization'))
            throw new ForbiddenException()
        if (installationScope === 'organization' && action !== 'cover' && action !== 'ensure-plugin') {
            const binding = await this.management.assertInstalledConfiguration(
                pluginName,
                appName,
                lifecycle.includes(action)
            )
            // A stale editor must not save or update the installation that setup will retire.
            if (
                binding === 'detached' &&
                ['save-settings', 'save-notifications', 'update', 'update-progress'].includes(action)
            )
                throw new ConflictException(t('server-ai:Error.ApplicationResetChanged'))
        }
        if (action === 'management') return this.management.detail(parseInput(managementTargetSchema, input))
        if (action === 'reset-preview') return this.management.preview(parseInput(managementTargetSchema, input))
        if (action === 'reset') return this.management.reset(parseInput(confirmResetSchema, input))
        if (action === 'update' || action === 'update-progress') {
            if (setup || !target.installationScope || target.installationScope === 'tenant')
                throw new ForbiddenException()
            if (action === 'update-progress')
                return this.applications.updateProgress(parseInput(applicationDetailQuerySchema, input))
            const update = parseInput(applicationUpdateSchema, input)
            if (update.standaloneBindings) throw invalidApplicationInitializeRequest()
            return this.applications.updateApplication(update)
        }
        if (action === 'role-sharing') {
            const app = await this.applications.resolveSharingApplication(parseInput(roleSharingQuery, input))
            return this.sharing.form(app)
        }
        if (action === 'share-users' || action === 'share-groups') {
            const query = parseInput(recipientSearchQuery, input)
            await this.applications.resolveSharingApplication(query)
            return this.sharing.candidates(query, action === 'share-groups')
        }
        if (setup && installationScope !== 'organization') throw new ForbiddenException()
        if (!installationScope || installationScope === 'tenant') throw invalidApplicationInitializeRequest()
        if (action === 'cover') {
            parseInput(applicationDetailQuerySchema, input)
            const { cover } = await this.applications.getCardImages(pluginName, appName)
            return { cover }
        }
        if (action === 'ensure-plugin') {
            parseInput(applicationDetailQuerySchema, input)
            return this.catalog.ensurePlugin(pluginName, appName)
        }
        if (action === 'detail' || action === 'initialize' || submission) {
            if (setup) await this.catalog.assertPluginsReady(pluginName, appName)
            if (submission) return this.applications.initialize(submission.initialization, {}, submission.sharing)
            if (action === 'initialize')
                return this.applications.initialize(parseInput(applicationInitializeSchema, input))
            parseInput(applicationDetailQuerySchema, input)
            const detail = await this.applications.getViewDetail(pluginName, appName, installationScope, { setup })
            if (setup && !getPluginApplicationScopes(detail.application.config.scope).includes('organization'))
                throw new ForbiddenException()
            return { ...detail, providerIcons: await this.providerIcons(detail.preflight) }
        }
        if (action === 'prepare-connector') {
            const { key } = parseInput(
                applicationDetailQuerySchema.extend({ key: z.string().trim().min(1).max(255) }),
                input
            )
            if (setup) await this.catalog.assertPluginsReady(pluginName, appName)
            const detail = await this.applications.getDetail(pluginName, appName, installationScope, { setup })
            const requirement = detail.preflight.connectorRequirements?.find((item) => item.key === key)
            if (detail.status.initializationAccess !== 'allowed' || !requirement?.providerAvailable)
                throw new ForbiddenException()
            const workspaceId =
                requirement.workspaceId ??
                (await this.applications.prepare(parseInput(applicationSetupSchema, target))).workspaceId
            if (!workspaceId) throw invalidApplicationInitializeRequest()
            return { workspaceId, provider: requirement.provider }
        }
        if (action === 'bind-connector')
            return this.applications.bindConnector(parseInput(applicationBindConnectorSchema, input))
        if (action === 'discard')
            return this.applications.discardConfiguration(parseInput(applicationSetupSchema, input))
        const definition = await this.applications.getDefinition(pluginName, appName, installationScope)
        if (setup && !getPluginApplicationScopes(definition.config.scope).includes('organization'))
            throw new ForbiddenException()
        if (action === 'model-setup') {
            const operation = parseInput(modelSetupSchema, input)
            return this.models.run(definition, operation)
        }
        if (action === 'save-settings')
            return this.settings.complete(
                definition,
                parseInput(saveOrganizationSettingsSchema, input).organizationSettings,
                (row) => this.applications.existingResourcesHealthy(row)
            )
        if (action === 'save-notifications')
            return this.notifications.save(
                definition,
                parseInput(setup ? setupApplicationNotifications : notificationsInput, input).notifications
            )
        parseInput(applicationDetailQuerySchema, input)
        if (action === 'settings') return this.settings.form(definition)
        if (action === 'notifications') return this.notifications.form(definition)
        throw invalidApplicationInitializeRequest()
    }
}
