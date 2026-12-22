// Invariants: preparation and discard lock the scoped installation row. Workspace creation
// and its installation reference commit together; configuration never publishes an Assistant.
// Credentials remain in the existing toolset APIs. Closing setup never deletes configuration.
import { AssistantSharingService } from '../../xpert/sharing/sharing.service'
import {
    detachedInstallation,
    lockApplicationLifecycle,
    pendingInitialization,
    resetApplication,
    workspaceWasRemoved
} from '../application/application-workspace-reset'
import { applicationInstallationIdentity } from '../application/application-scope'
import {
    PLUGIN_APPLICATION_INSTALLATION_STATUS as Status,
    IPluginApplicationInstallation,
    PluginApplicationToolsetSelection,
    PluginTemplateApplicationSummary,
    resolveI18nText
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ConflictException, Injectable, Optional } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { EntityManager, In, Repository } from 'typeorm'
import { t } from 'i18next'
import { Connector } from '../../connector/connector.entity'
import { ConnectorOAuthSession } from '../../connector/connector-oauth-session.entity'
import { ConnectorPersonalGrant } from '../../connector/connector-personal-grant.entity'
import { ConnectorRuntimeAudit } from '../../connector/connector-runtime-audit.entity'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { PluginApplicationConnectorsService } from '../application-connectors/plugin-application-connectors.service'
import { PluginApplicationToolsetsService } from '../application-toolsets/plugin-application-toolsets.service'

export interface ResolvedApplication {
    application: PluginTemplateApplicationSummary
    pluginVersion: string | null
    templateId: string
    templateVersion: string | null
}

export function canDiscardApplicationConfiguration(installation: IPluginApplicationInstallation) {
    return (
        [Status.CONFIGURING, Status.FAILED].some((status) => status === installation.status) &&
        !installation.xpertId &&
        !installation.knowledgebaseIds?.length &&
        Object.keys(installation.resourceRefs ?? {}).every(
            (key) => key === 'workspace' || key.startsWith('toolset:') || key.startsWith('connector:')
        )
    )
}

@Injectable()
export class PluginApplicationSetupService {
    constructor(
        @InjectRepository(PluginApplicationInstallation)
        private readonly installations: Repository<PluginApplicationInstallation>,
        private readonly access: XpertWorkspaceAccessService,
        private readonly toolsets: PluginApplicationToolsetsService,
        private readonly sharing: AssistantSharingService,
        @Optional()
        private readonly connectors?: PluginApplicationConnectorsService
    ) {}

    /** Direct initialization already holds the session lock. Recheck the old binding after preflight. */
    async resetRemovedWorkspace(previous: PluginApplicationInstallation) {
        await this.installations.manager.transaction(async (manager) => {
            const row = await this.lock(manager, { ...previous, scope: previous.declaredScope }, 'setup')
            if (
                row.id !== previous.id ||
                row.workspaceId !== previous.workspaceId ||
                !(await detachedInstallation(manager, row))
            )
                this.conflict()
            await resetApplication(manager, row, this.sharing, 'recover')
        })
    }

    async prepare(resolved: ResolvedApplication) {
        const scope = this.scope(resolved.application)
        return this.installations.manager.transaction(async (manager) => {
            const repository = manager.getRepository(PluginApplicationInstallation)
            const first = await this.createOrLock(manager, resolved)
            let installation = first.installation
            const busy = installation.status === Status.INITIALIZING || installation.updateRelease?.status === 'running'
            if (busy && !installation.workspaceId) this.conflict()
            const workspaces = manager.getRepository(XpertWorkspace)
            const workspace = installation.workspaceId
                ? await workspaces.findOneBy({
                      id: installation.workspaceId,
                      tenantId: installation.tenantId,
                      organizationId: installation.organizationId
                  })
                : null
            if (workspace) {
                if (busy) this.conflict()
                if (
                    installation.declaredScope === 'personal' &&
                    (workspace.ownerId !== installation.ownerUserId ||
                        workspace.settings?.system?.applicationInstallationId !== installation.id)
                )
                    this.conflict()
                await this.access.assertCanAuthor(workspace.id)
                return installation
            }
            if (!first.created && (installation.workspaceId || pendingInitialization(installation))) {
                if (installation.workspaceId && !(await workspaceWasRemoved(workspaces, installation))) this.conflict()
                await lockApplicationLifecycle(manager, installation)
                await resetApplication(manager, installation, this.sharing, 'recover')
                const replacement = await this.createOrLock(manager, resolved)
                if (!replacement.created) this.conflict()
                installation = replacement.installation
            }
            if (!canDiscardApplicationConfiguration(installation)) this.conflict()
            const application = resolved.application
            const localized = (value: Parameters<typeof resolveI18nText>[0], fallback: string) =>
                resolveI18nText(value, RequestContext.getLanguageCode()) ?? fallback
            const prepared = await workspaces.save(
                workspaces.create({
                    tenantId: scope.tenantId,
                    organizationId: scope.organizationId,
                    createdById: RequestContext.currentUserId(),
                    updatedById: RequestContext.currentUserId(),
                    ownerId: RequestContext.currentUserId(),
                    name: localized(application.config.workspace.name, 'Application Workspace'),
                    description: localized(application.config.workspace.description, ''),
                    status: 'active',
                    settings: {
                        access: { visibility: 'private' },
                        system: {
                            kind: 'plugin-app',
                            pluginName: application.pluginName,
                            appName: application.appName,
                            applicationInstallationId: installation.id
                        }
                    }
                })
            )
            installation.workspaceId = prepared.id
            installation.resourceRefs = { workspace: prepared.id }
            installation.status = Status.CONFIGURING
            installation.errorCode = null
            installation.errorMessage = null
            return repository.save(installation)
        })
    }

    async bind(application: PluginTemplateApplicationSummary, selection: PluginApplicationToolsetSelection) {
        return this.installations.manager.transaction(async (manager) => {
            const installation = await this.lock(manager, application)
            if (!canDiscardApplicationConfiguration(installation) || !installation.workspaceId) this.conflict()
            await this.access.assertCanAuthor(installation.workspaceId)
            await this.toolsets.bind(application, selection, installation, manager)
            return installation
        })
    }

    async bindConnector(application: PluginTemplateApplicationSummary, selection: { key: string; bindingId: string }) {
        if (!this.connectors) this.conflict()
        return this.installations.manager.transaction(async (manager) => {
            const installation = await this.lock(manager, application)
            if (installation.status === Status.INITIALIZING || !installation.workspaceId) this.conflict()
            await this.access.assertCanAuthor(installation.workspaceId)
            await this.connectors.bind(application, selection, installation, manager)
            return installation
        })
    }

    async discard(application: PluginTemplateApplicationSummary) {
        return this.installations.manager.transaction(async (manager) => {
            const installation = await this.lock(manager, application)
            if (!canDiscardApplicationConfiguration(installation)) this.conflict()
            await lockApplicationLifecycle(manager, installation)
            if (installation.workspaceId) {
                const workspaces = manager.getRepository(XpertWorkspace)
                const workspace = await workspaces.findOne({
                    where: {
                        id: installation.workspaceId,
                        tenantId: installation.tenantId,
                        organizationId: installation.organizationId
                    },
                    lock: { mode: 'pessimistic_write' }
                })
                if (workspace) {
                    await this.access.assertCanManage(workspace.id)
                    const owner = workspace.settings?.system
                    if (
                        owner?.kind !== 'plugin-app' ||
                        owner.pluginName !== application.pluginName ||
                        owner.appName !== application.appName ||
                        (owner.applicationInstallationId && owner.applicationInstallationId !== installation.id) ||
                        (installation.declaredScope === 'personal' && workspace.ownerId !== installation.ownerUserId)
                    )
                        this.conflict()
                    // Refuse cleanup if the prepared Workspace has since been used for other resources.
                    // The Workspace row lock also blocks new FK references until this transaction ends.
                    for (const metadata of manager.connection.entityMetadatas) {
                        if (
                            metadata.target === XpertToolset ||
                            metadata.target === Connector ||
                            metadata.target === ConnectorOAuthSession ||
                            metadata.target === ConnectorRuntimeAudit ||
                            metadata.target === PluginApplicationInstallation ||
                            !metadata.columns.some((column) => column.propertyName === 'workspaceId')
                        )
                            continue
                        if (
                            await manager
                                .getRepository(metadata.target)
                                .createQueryBuilder('resource')
                                .withDeleted()
                                .where('resource.workspaceId = :workspaceId', { workspaceId: workspace.id })
                                .getExists()
                        )
                            this.conflict()
                    }
                    await this.deletePreparedWorkspaceConnectors(manager, workspace.id, installation.tenantId)
                    await manager.getRepository(XpertToolset).delete({
                        workspaceId: workspace.id,
                        tenantId: installation.tenantId,
                        organizationId: installation.organizationId
                    })
                    await workspaces.delete({
                        id: workspace.id,
                        tenantId: installation.tenantId,
                        organizationId: installation.organizationId
                    })
                }
            }
            await resetApplication(manager, installation, this.sharing, 'delete')
        })
    }

    private async deletePreparedWorkspaceConnectors(manager: EntityManager, workspaceId: string, tenantId: string) {
        const connectorRepo = manager.getRepository(Connector)
        if (!connectorRepo) return
        const connectors = await connectorRepo.find({
            where: { workspaceId, tenantId }
        })
        const connectorIds = connectors.map((item) => item.id).filter(Boolean)

        const personalGrantRepo = manager.getRepository(ConnectorPersonalGrant)
        if (personalGrantRepo && connectorIds.length) {
            await personalGrantRepo.delete({ tenantId, connectorId: In(connectorIds) })
        }

        const sessionRepo = manager.getRepository(ConnectorOAuthSession)
        if (sessionRepo) {
            await sessionRepo.delete({ tenantId, workspaceId })
            if (connectorIds.length) {
                await sessionRepo.delete({ tenantId, connectorId: In(connectorIds) })
            }
        }

        await connectorRepo.delete({ tenantId, workspaceId })
    }

    private async createOrLock(manager: EntityManager, resolved: ResolvedApplication) {
        const inserted = await manager
            .getRepository(PluginApplicationInstallation)
            .createQueryBuilder()
            .insert()
            .values({
                ...this.scope(resolved.application),
                declaredScope: resolved.application.scope,
                status: Status.CONFIGURING,
                pluginVersion: resolved.pluginVersion,
                templateId: resolved.templateId,
                templateVersion: resolved.templateVersion,
                createdById: RequestContext.currentUserId(),
                updatedById: RequestContext.currentUserId()
            })
            .orIgnore()
            .returning(['id'])
            .execute()
        const installation = await this.lock(manager, resolved.application, 'setup')
        return { installation, created: inserted.raw[0]?.id === installation.id }
    }

    private async lock(
        manager: EntityManager,
        application: Pick<PluginTemplateApplicationSummary, 'pluginName' | 'appName' | 'scope'>,
        purpose: 'setup' | 'configure' = 'configure'
    ) {
        const installation = await manager.getRepository(PluginApplicationInstallation).findOne({
            where: this.scope(application),
            lock: { mode: 'pessimistic_write' }
        })
        if (!installation || (purpose === 'configure' && installation.updateRelease?.status === 'running'))
            this.conflict()
        return installation
    }

    private scope(application: Pick<PluginTemplateApplicationSummary, 'pluginName' | 'appName' | 'scope'>) {
        return applicationInstallationIdentity(application)
    }

    private conflict(): never {
        throw new ConflictException(
            t('server-ai:Error.ApplicationSetupConflict', {
                defaultValue:
                    'The application state has changed or its Workspace contains other resources. Refresh setup before continuing.'
            })
        )
    }
}
