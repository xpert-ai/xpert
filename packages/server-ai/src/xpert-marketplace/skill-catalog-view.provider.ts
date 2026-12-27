import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common'
import {
    AIPermissionsEnum,
    type ISkillRepositoryIndex,
    type XpertExtensionViewManifest,
    type XpertResolvedViewHostContext,
    type XpertViewActionRequest,
    type XpertViewActionResult,
    type XpertViewQuery
} from '@xpert-ai/contracts'
import { RequestContext, ViewExtensionProvider, type IXpertViewExtensionProvider } from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { z } from 'zod/v3'
import { builtinRemoteEntry } from '../view-extension/builtin-remote-entry'
import { SkillPackageService } from '../skill-package/skill-package.service'
import { SkillRepositoryIndexService } from '../skill-repository/repository-index/skill-repository-index.service'
import { XpertWorkspaceAccessService } from '../xpert-workspace/workspace-access.service'

export const SKILL_CATALOG_SLOT = 'organization.explore-skills'
export const SKILL_CATALOG_PROVIDER = 'platform.skill-catalog'

const querySchema = z
    .object({
        workspaceId: z.string().uuid().optional(),
        search: z.string().trim().max(200).optional(),
        skip: z.number().int().min(0).max(100000).default(0),
        take: z.number().int().min(1).max(100).default(60)
    })
    .strict()

const installSchema = z
    .object({
        workspaceId: z.string().uuid(),
        indexId: z.string().uuid()
    })
    .strict()

@ViewExtensionProvider(SKILL_CATALOG_PROVIDER)
export class SkillCatalogViewProvider implements IXpertViewExtensionProvider {
    constructor(
        private readonly indexes: SkillRepositoryIndexService,
        private readonly packages: SkillPackageService,
        private readonly workspaces: XpertWorkspaceAccessService
    ) {}

    supports(context: XpertResolvedViewHostContext) {
        return (
            context.hostType === 'organization' &&
            !!context.organizationId &&
            context.hostId === context.organizationId &&
            context.organizationId === RequestContext.getOrganizationId() &&
            context.userId === RequestContext.currentUserId() &&
            context.tenantId === RequestContext.currentTenantId() &&
            !RequestContext.currentApiPrincipal() &&
            RequestContext.hasPermission(AIPermissionsEnum.XPERT_VIEW)
        )
    }

    getViewManifests(context: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
        if (!this.supports(context) || slot !== SKILL_CATALOG_SLOT) return []
        return [
            {
                key: 'directory',
                title: { en_US: 'Skills', zh_Hans: '技能' },
                hostType: 'organization',
                slot: SKILL_CATALOG_SLOT,
                source: { provider: SKILL_CATALOG_PROVIDER },
                refreshable: true,
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: 'skill-catalog' },
                    dataSource: { mode: 'platform' }
                },
                dataSource: {
                    mode: 'platform',
                    cache: { enabled: false },
                    querySchema: {
                        supportsSearch: true,
                        supportsParameters: true,
                        supportsPagination: true,
                        defaultPageSize: 60
                    }
                },
                clientCommands: [{ key: 'installed-count' }],
                actions: [
                    {
                        key: 'install',
                        label: { en_US: 'Install skill', zh_Hans: '安装技能' },
                        actionType: 'invoke'
                    }
                ]
            }
        ]
    }

    getRemoteComponentEntry() {
        return builtinRemoteEntry(__dirname, 'skill-catalog', 'Skill catalog')
    }

    async getViewData(context: XpertResolvedViewHostContext, _viewKey: string, query: XpertViewQuery) {
        this.ensureSupported(context)
        const parsed = querySchema.safeParse({
            ...(query.search === undefined ? {} : { search: query.search }),
            ...(query.parameters ?? {})
        })
        if (!parsed.success) throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))

        const { workspaceId, search, skip, take } = parsed.data
        const workspace = workspaceId ? await this.assertOrganizationWorkspace(workspaceId, context) : null
        const canInstall = workspace?.capabilities.canWrite === true
        const result = await this.indexes.findMarketplace({ skip, take, order: { updatedAt: 'DESC' } }, search)
        const installedIds = canInstall && workspaceId ? await this.installedIndexIds(workspaceId) : new Set<string>()
        const items = result.items.map((item) => toCatalogItem(item, installedIds.has(item.id)))
        return {
            items,
            total: result.total,
            canInstall,
            readOnly: !canInstall,
            installedCount: installedIds.size
        }
    }

    async executeViewAction(
        context: XpertResolvedViewHostContext,
        _viewKey: string,
        actionKey: string,
        request: XpertViewActionRequest
    ): Promise<XpertViewActionResult> {
        this.ensureSupported(context)
        if (actionKey !== 'install') throw new NotFoundException()
        const input = installSchema.safeParse(request.input)
        if (!input.success) throw new BadRequestException(t('server:ViewExtension.Errors.QueryParameters'))
        await this.assertOrganizationWorkspace(input.data.workspaceId, context, true)
        const installed = await this.packages.installSkillPackage(input.data.workspaceId, input.data.indexId)
        return { success: true, data: { id: installed.id }, refresh: true }
    }

    private async installedIndexIds(workspaceId: string) {
        const user = RequestContext.currentUser()
        if (!user) return new Set<string>()
        const result = await this.packages.getAllByWorkspace(
            workspaceId,
            { take: 1000, skip: 0, where: {}, order: {}, withDeleted: false, relations: ['skillIndex'] },
            false,
            user
        )
        return new Set(result.items.map((item) => item.skillIndexId).filter((id): id is string => !!id))
    }

    private async assertOrganizationWorkspace(
        workspaceId: string,
        context: XpertResolvedViewHostContext,
        write = false
    ) {
        const access = write
            ? await this.workspaces.assertCanWrite(workspaceId)
            : await this.workspaces.getAccess(workspaceId)
        if (access.workspace.organizationId && access.workspace.organizationId !== context.organizationId) {
            throw new ForbiddenException()
        }
        return access
    }

    private ensureSupported(context: XpertResolvedViewHostContext) {
        if (!this.supports(context)) throw new ForbiddenException()
    }
}

function toCatalogItem(item: ISkillRepositoryIndex, installed: boolean) {
    return {
        id: item.id,
        name: item.name || item.skillId || item.skillPath,
        description: item.description || '',
        publisher: item.publisher?.displayName || item.publisher?.name || item.publisher?.handle || '',
        tags: item.tags ?? [],
        installed
    }
}
