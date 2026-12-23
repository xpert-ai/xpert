import { ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { PLUGIN_APPLICATION_INSTALLATION_STATUS as Status } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { getConfig } from '@xpert-ai/server-config'
import { t } from 'i18next'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { EntityManager, In, Repository } from 'typeorm'
import { AssistantSharingService } from '../../xpert/sharing/sharing.service'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { XpertWorkspaceService } from '../../xpert-workspace/workspace.service'
import { ApplicationAccessService } from '../application/application-access.service'
import { applicationInitializationAccess, installationBoundary } from '../application/application-scope'
import {
    detachedInstallation,
    pendingInitialization,
    resetWorkspaceTransaction,
    workspaceWasRemoved
} from '../application/application-workspace-reset'
import { PluginApplicationService } from '../application/plugin-application.service'
import { canDiscardApplicationConfiguration } from '../application-setup/plugin-application-setup.service'
import { PluginApplicationInstallation as Installation } from '../plugin-application-installation.entity'
import { businessImpact, resetResources, resourceCounts } from './application-impact'
import type { ConfirmReset, ManagementScope, ManagementTarget } from './application-management.schema'

function conflict(): never {
    throw new ConflictException(t('server-ai:Error.ApplicationResetChanged'))
}

function matches(row: Installation, space: XpertWorkspace) {
    const owner = space.settings?.system
    return (
        row.workspaceId === space.id &&
        row.tenantId === space.tenantId &&
        row.organizationId === space.organizationId &&
        owner?.kind === 'plugin-app' &&
        owner.pluginName === row.pluginName &&
        owner.appName === row.appName &&
        (!owner.applicationInstallationId || owner.applicationInstallationId === row.id) &&
        (row.declaredScope !== 'personal' || row.ownerUserId === space.ownerId)
    )
}

function busy(row: Installation) {
    return row.status === Status.INITIALIZING || row.updateRelease?.status === 'running'
}

function resettable(row: Installation) {
    return !busy(row) && !canDiscardApplicationConfiguration(row)
}

@Injectable()
export class ApplicationManagementService {
    private readonly logger = new Logger(ApplicationManagementService.name)

    constructor(
        @InjectRepository(Installation) private readonly installations: Repository<Installation>,
        private readonly applications: PluginApplicationService,
        private readonly access: ApplicationAccessService,
        private readonly workspaces: XpertWorkspaceService,
        private readonly workspaceAccess: XpertWorkspaceAccessService,
        private readonly sharing: AssistantSharingService
    ) {}

    private boundary(scope: ManagementScope) {
        const tenantId = RequestContext.currentTenantId()
        const organizationId = RequestContext.getOrganizationId()
        const userId = RequestContext.currentUserId()
        if (!tenantId || !organizationId || !userId || applicationInitializationAccess({ scope }) !== 'allowed')
            throw new ForbiddenException(t('server-ai:Error.ApplicationOrganizationAccessDenied'))
        return {
            tenantId,
            organizationId,
            ...installationBoundary(organizationId, scope === 'personal' ? userId : undefined)
        }
    }

    private async target({ pluginName, appName, installationScope }: ManagementTarget) {
        const boundary = this.boundary(installationScope)
        const definition = await this.applications.getDefinition(pluginName, appName, installationScope)
        await this.access.assertCanInitialize(definition)
        if (
            definition.scope !== installationScope ||
            definition.pluginName !== pluginName ||
            definition.appName !== appName
        )
            conflict()
        return { where: { ...boundary, pluginName, appName }, definition }
    }

    async list(installationScope: ManagementScope) {
        const where = this.boundary(installationScope)
        const definitions = await this.applications.managementCards(installationScope)
        const rows = await this.installations.find({
            where,
            select: {
                id: true,
                pluginName: true,
                appName: true,
                status: true,
                workspaceId: true,
                xpertId: true
            }
        })
        const workspaceIds = rows.flatMap((row) => (row.workspaceId ? [row.workspaceId] : []))
        const existing = new Set(
            workspaceIds.length
                ? (
                      await this.installations.manager.find(XpertWorkspace, {
                          select: { id: true },
                          where: {
                              tenantId: where.tenantId,
                              organizationId: where.organizationId,
                              id: In(workspaceIds)
                          },
                          withDeleted: true
                      })
                  ).map((space) => space.id)
                : []
        )
        const key = (app: { pluginName: string; appName: string }) => JSON.stringify([app.pluginName, app.appName])
        const unmatched = new Map(rows.map((row) => [key(row), row]))
        const cards = definitions.map((card) => {
            const id = key(card.application)
            const row = unmatched.get(id)
            unmatched.delete(id)
            const installed = row && !pendingInitialization(row) && (!row.workspaceId || existing.has(row.workspaceId))
            return {
                ...card,
                status: {
                    appId: card.application.id,
                    installationScope,
                    initializationAccess: 'allowed' as const,
                    status: installed ? row.status : ('not_installed' as const),
                    ...(installed ? { installationId: row.id } : {})
                }
            }
        })
        const unavailable = Array.from(unmatched.values(), ({ pluginName, appName }) => ({ pluginName, appName }))
        return { cards, unavailable }
    }

    private async uniqueBinding(manager: EntityManager, row: Installation, space: XpertWorkspace) {
        return (
            matches(row, space) &&
            (await manager.countBy(Installation, {
                tenantId: row.tenantId,
                organizationId: row.organizationId,
                workspaceId: space.id
            })) === 1
        )
    }

    async owner(workspaceId: string) {
        await this.access.assertMembership()
        const { workspace } = await this.workspaceAccess.assertCanManage(workspaceId)
        const rows = await this.installations.find({
            where: [
                { ...this.boundary('organization'), workspaceId },
                { ...this.boundary('personal'), workspaceId }
            ],
            take: 2
        })
        if (rows.length !== 1 || !(await this.uniqueBinding(this.installations.manager, rows[0], workspace))) conflict()
        const { pluginName, appName, declaredScope: installationScope } = rows[0]
        if (installationScope !== 'personal' && installationScope !== 'organization') conflict()
        return { pluginName, appName, installationScope }
    }

    // A view can outlive its original permissions. Scope every operation to the current
    // binding, including saves and advanced editors opened after the initial detail read.
    async assertInstalledConfiguration(pluginName: string, appName: string, requireBound = false) {
        const row = await this.installations.findOneBy({ ...this.boundary('organization'), pluginName, appName })
        if (!row || (row.status !== Status.READY && row.status !== Status.DEGRADED)) {
            if (requireBound) conflict()
            return
        }
        await this.access.assertMembership()
        if (!row.workspaceId) conflict()
        if (!busy(row) && (await detachedInstallation(this.installations.manager, row))) {
            if (requireBound) conflict()
            return 'detached' as const
        }
        const { workspace } = await this.workspaceAccess.assertCanManage(row.workspaceId)
        if (workspace.status === 'archived' || !(await this.uniqueBinding(this.installations.manager, row, workspace)))
            conflict()
    }

    async detail(target: ManagementTarget) {
        const { where, definition } = await this.target(target)
        const row = await this.installations.findOneBy(where)
        if (!row) return { state: 'new', canReset: false }
        const manager = this.installations.manager
        if (pendingInitialization(row))
            return { state: 'retained', canReset: false, business: await businessImpact(manager, row) }
        if (!row.workspaceId) return { state: busy(row) ? 'busy' : 'unbound', canReset: false }
        const space = await manager.findOne(XpertWorkspace, {
            where: { id: row.workspaceId, tenantId: row.tenantId, organizationId: row.organizationId },
            relations: { members: true }
        })
        if (!space) {
            if (!(await workspaceWasRemoved(manager.getRepository(XpertWorkspace), row)))
                return { state: 'removed', canReset: false }
            return { state: 'missing', canReset: false, business: await businessImpact(manager, row) }
        }
        if (!(await this.uniqueBinding(manager, row, space))) return { state: 'conflict', canReset: false }
        if (space.status === 'archived') return { state: 'archived', canReset: false }
        const capabilities = await this.workspaceAccess.getCapabilities(space, { includePublishedRunAccess: false })
        const state = busy(row) ? 'busy' : canDiscardApplicationConfiguration(row) ? 'draft' : 'bound'
        const missing =
            capabilities.canRead && row.status === Status.DEGRADED && row.errorCode === 'resource_missing'
                ? await this.applications.missingResources(row, definition)
                : []
        return {
            state,
            missing,
            canReset: capabilities.canManage && resettable(row),
            canDiscard: capabilities.canManage && state === 'draft',
            ...(capabilities.canRead
                ? { workspace: { id: space.id, name: space.name }, resources: await resourceCounts(manager, space.id) }
                : {}),
            ...(capabilities.canManage ? { business: await businessImpact(manager, row) } : {})
        }
    }

    private async resolve(target: ManagementTarget) {
        const row = await this.installations.findOneBy((await this.target(target)).where)
        if (!row?.workspaceId || !resettable(row)) conflict()
        const space = await this.workspaces.assertCanResetApplicationWorkspace(row.workspaceId)
        if (!matches(row, space)) conflict()
        return { row, space }
    }

    private async review(manager: EntityManager, row: Installation, space: XpertWorkspace, version?: string) {
        if (!resettable(row) || space.status === 'archived' || !(await this.uniqueBinding(manager, row, space)))
            conflict()
        const business = await businessImpact(manager, row)
        const occupyingProjects = await manager.count(XpertProject, {
            where: { tenantId: row.tenantId, organizationId: row.organizationId, workspaceId: space.id },
            withDeleted: true
        })
        const { roleSharing } = await manager.findOneOrFail(Installation, {
            where: { id: row.id, tenantId: row.tenantId, organizationId: row.organizationId },
            select: { id: true, roleSharing: true }
        })
        const external = roleSharing ? await this.sharing.previewSetupRevocations(manager, space.id, roleSharing) : []
        const { resources, revisions } = await resetResources(manager, space.id, !!version)
        const impact = {
            workspaceName: space.name,
            resources,
            business,
            occupyingProjects,
            externalAssistants: external.length
        }
        if (occupyingProjects) {
            if (version) conflict()
            return { ...impact, version: null }
        }
        const expires = version ? Number(version.split('.')[0]) : Date.now() + 300000
        const signed = JSON.stringify([
            expires,
            RequestContext.currentUserId(),
            row.tenantId,
            row.organizationId,
            row.scopeKey,
            row.pluginName,
            row.appName,
            row.id,
            row.status,
            row.updatedAt,
            space.id,
            space.ownerId,
            space.settings?.system,
            impact,
            revisions,
            external,
            roleSharing
        ])
        const signature = createHmac('sha256', getConfig().authOptions.jwtSecret)
            .update('application-reset/v2/' + signed)
            .digest('hex')
        const expected = expires + '.' + signature
        if (
            version &&
            (expires <= Date.now() ||
                version.length !== expected.length ||
                !timingSafeEqual(Buffer.from(expected), Buffer.from(version)))
        )
            conflict()
        return { ...impact, version: expected }
    }

    async preview(target: ManagementTarget) {
        const { row, space } = await this.resolve(target)
        return this.review(this.installations.manager, row, space)
    }

    async reset(input: ConfirmReset) {
        if (!input.version) conflict()
        const { row, space } = await this.resolve(input)
        let summary: {
            resources: Awaited<ReturnType<typeof resetResources>>['resources']
            externalAssistants: number
            activeAppointments: number
        }
        const { outcome } = await resetWorkspaceTransaction(this.installations.manager, space, this.sharing, {
            installationId: row.id,
            verify: async (manager, current, workspace) => {
                const { where: identity } = await this.target(input)
                if (
                    current.pluginName !== identity.pluginName ||
                    current.appName !== identity.appName ||
                    current.scopeKey !== identity.scopeKey ||
                    current.declaredScope !== input.installationScope
                )
                    conflict()
                await this.workspaces.assertCanResetApplicationWorkspace(workspace.id)
                const impact = await this.review(manager, current, workspace, input.version)
                if (impact.business.retained && !input.acknowledgeArchive) conflict()
                summary = {
                    resources: impact.resources,
                    externalAssistants: impact.externalAssistants,
                    activeAppointments: impact.business.activeAppointments
                }
                return impact.business.retained ? 'archived' : 'deleted'
            }
        })
        this.logger.log({
            event: 'application.reset',
            actor: RequestContext.currentUserId(),
            installationId: row.id,
            scope: row.declaredScope,
            outcome,
            summary
        })
        return { outcome }
    }
}
