import { AssistantAppointment } from '../../assistant-appointment/assistant-appointment.entity'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { AIPermissionsEnum, XpertAccessRequestStatusEnum, XpertTypeEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { In, IsNull, Not, Repository } from 'typeorm'
import { z } from 'zod/v3'
import { assistantRows } from '../../assistant-appointment/assistant-appointment-policy'
import { applicationAssistantWorkspace } from '../../plugin-resource/application/application-assistant-workspace'
import { applicationCard } from '../../plugin-resource/application/application-card'
import { applicationDetailQuerySchema } from '../../plugin-resource/application/application-scope.schema'
import { PluginApplicationService } from '../../plugin-resource/application/plugin-application.service'
import { catalogThumbnail } from '../../shared/catalog-thumbnail'
import { Xpert } from '../../xpert/xpert.entity'
import { PublishedXpertAccessService } from '../../xpert/published-access'
import { AssistantSharingService } from '../../xpert/sharing/sharing.service'
import { sharingGroupsSchema, sharingSearchSchema } from '../../xpert/sharing/sharing.schema'
import { XpertAccessRequest } from '../../xpert-marketplace/xpert-access-request.entity'
import { XpertMarketplaceService } from '../../xpert-marketplace/xpert-marketplace.service'
import { parseInput } from './application-view.schema'

export const teamActions = [
    'team',
    'request-expert',
    'expert-sharing',
    'expert-candidates',
    'save-expert-sharing',
    'expert-requests',
    'review-expert-request'
]
const target = applicationDetailQuerySchema.extend({ installationScope: z.literal('organization') })
const expert = target.extend({ key: z.string().min(1).max(512), expertId: z.string().uuid() })
const selection = z.array(z.string().uuid()).max(100)
const save = expert.extend({ add: selection, remove: selection, groups: sharingGroupsSchema.optional() })

@Injectable()
export class ApplicationTeamService {
    constructor(
        private readonly apps: PluginApplicationService,
        private readonly published: PublishedXpertAccessService,
        private readonly sharing: AssistantSharingService,
        private readonly marketplace: XpertMarketplaceService,
        @InjectRepository(Xpert) private readonly experts: Repository<Xpert>,
        private readonly workspaces: XpertWorkspaceAccessService
    ) {}

    // Always resolve the requested role from the current organization installation. Never
    // grant access to an arbitrary id, previous version or a detached standalone expert.
    async run(action: string, input: unknown) {
        const query = parseInput(target.strip(), input)
        const { resolved, installation, status } = await this.apps.installedTeam(query)
        if (
            status.installationScope === 'personal' ||
            !installation?.workspaceId ||
            installation.declaredScope !== 'organization' ||
            !['ready', 'degraded'].includes(status.status)
        )
            throw new ForbiddenException()
        const { tenantId, organizationId } = installation
        const rows = assistantRows(resolved, installation)
        const ids = rows.flatMap((row) => (row.xpertId ? [row.xpertId] : []))
        const published = ids.length
            ? await this.experts.find({
                  where: {
                      tenantId,
                      organizationId,
                      id: In(ids),
                      latest: true,
                      publishAt: Not(IsNull()),
                      active: true,
                      type: XpertTypeEnum.Agent
                  },
                  relations: ['agent'],
                  select: {
                      id: true,
                      workspaceId: true,
                      title: true,
                      titleCN: true,
                      avatar: true,
                      slug: true,
                      agent: { id: true, title: true }
                  },
                  loadEagerRelations: false
              })
            : []
        const byId = new Map(
            published
                .filter((item) => item.workspaceId === applicationAssistantWorkspace(installation, item.id))
                .map((item) => [item.id, item])
        )
        if (action === 'team') {
            parseInput(target, input)
            const userId = RequestContext.currentUserId()
            const [available, requests, terms] = await Promise.all([
                this.published.accessiblePublishedIds([...byId.keys()]),
                this.experts.manager.find(XpertAccessRequest, {
                    where: { tenantId, organizationId, xpertId: In([...byId.keys()]), requesterId: userId },
                    select: { xpertId: true, status: true },
                    loadEagerRelations: false
                }),
                resolved.appRoles?.length
                    ? this.experts.manager.find(AssistantAppointment, {
                          where: {
                              tenantId,
                              organizationId,
                              installationId: installation.id,
                              endsAt: IsNull(),
                              xpertId: In([...byId.keys()])
                          },
                          select: { xpertId: true, roleKey: true }
                      })
                    : []
            ])
            const canManage = new Map<string, boolean>()
            if (this.sharing.setupCapabilities().canManage) {
                await Promise.all(
                    [...byId.keys()].map(async (id) => {
                        try {
                            canManage.set(id, (await this.sharing.load(id)).capabilities.canManageAccess)
                        } catch (error) {
                            if (!(error instanceof ForbiddenException || error instanceof NotFoundException))
                                throw error
                        }
                    })
                )
            }
            const managed = [...byId.keys()].filter((id) => canManage.get(id))
            const pending = managed.length
                ? await this.experts.manager.find(XpertAccessRequest, {
                      where: {
                          tenantId,
                          organizationId,
                          status: XpertAccessRequestStatusEnum.REQUESTED,
                          xpertId: In(managed),
                          requesterId: Not(userId)
                      },
                      select: { xpertId: true },
                      loadEagerRelations: false
                  })
                : []
            const counts = new Map<string, number>()
            for (const row of pending) counts.set(row.xpertId, (counts.get(row.xpertId) ?? 0) + 1)
            const members = await Promise.all(
                rows.map(async (row) => {
                    const item = byId.get(row.xpertId)
                    const common = { key: row.key, primary: row.role === 'primary', title: row.title }
                    if (!item) return { ...common, state: 'unavailable', canManage: false }
                    const roleKey = terms.find((term) => term.xpertId === item.id)?.roleKey
                    const roleTitle = resolved.appRoles?.find((role) => role.key === roleKey)?.title
                    // Suites often use the app or role label as the installed title. A published
                    // agent may also carry a personal name followed by the appointed role.
                    const fullTitle = item.agent?.title?.trim()
                    const suffix = roleTitle?.zh_Hans && ' · ' + roleTitle.zh_Hans
                    const name =
                        fullTitle && suffix && fullTitle.endsWith(suffix)
                            ? fullTitle.slice(0, -suffix.length).trim()
                            : ''
                    const request = requests.find((r) => r.xpertId === item.id)
                    const state = available.has(item.id)
                        ? 'available'
                        : request?.status === XpertAccessRequestStatusEnum.REQUESTED
                          ? 'pending'
                          : 'locked'
                    const avatar = item.avatar?.url ? await catalogThumbnail(item.avatar.url, 96) : null
                    return {
                        ...common,
                        id: item.id,
                        title:
                            name || item.titleCN || item.title
                                ? {
                                      zh_Hans: name || item.titleCN || item.title,
                                      en_US: item.title || item.titleCN || name
                                  }
                                : row.title,
                        roleTitle,
                        avatar,
                        state,
                        ...(state === 'available' ? { slug: item.slug } : {}),
                        ...(canManage.get(item.id) ? { pendingCount: counts.get(item.id) ?? 0 } : {}),
                        canManage: canManage.get(item.id) === true
                    }
                })
            )
            let managesInstallation = canManage.get(installation.xpertId) === true
            // A broken lead expert cannot be used to check the authority to repair its workspace.
            if (
                status.initializationAccess === 'allowed' &&
                status.status === 'degraded' &&
                !byId.has(installation.xpertId)
            ) {
                const space = await this.experts.manager.findOne(XpertWorkspace, {
                    where: { tenantId, organizationId, id: installation.workspaceId },
                    relations: { members: true }
                })
                managesInstallation =
                    !!space &&
                    (await this.workspaces.getCapabilities(space, { includePublishedRunAccess: false })).canManage
            }
            return {
                application: applicationCard(resolved.application).application,
                members,
                status: status.status,
                canConfigure: status.initializationAccess === 'allowed' && managesInstallation
            }
        }
        const { key, expertId } = parseInput(expert.strip(), input)
        if (!rows.some((row) => row.key === key && row.xpertId === expertId) || !byId.has(expertId))
            throw new ForbiddenException()
        if (action === 'request-expert') {
            const { reason } = parseInput(expert.extend({ reason: z.string().trim().max(500).optional() }), input)
            if (!RequestContext.hasPermission(AIPermissionsEnum.CHAT_VIEW)) throw new ForbiddenException()
            const request = await this.marketplace.requestAccess(expertId, { reason })
            return { status: request.status }
        }
        if (action === 'expert-requests' || action === 'review-expert-request') {
            if (!this.sharing.setupCapabilities().canManage) throw new ForbiddenException()
            await this.sharing.assertManage(expertId)
            if (action === 'expert-requests') {
                parseInput(expert, input)
                const rows = await this.marketplace.findReviewableRequests(expertId)
                return {
                    requests: rows.map(({ id, requester, reason, updatedAt }) => ({
                        id,
                        reason,
                        submittedAt: updatedAt,
                        name:
                            [requester?.firstName, requester?.lastName].filter(Boolean).join(' ') ||
                            requester?.username ||
                            null,
                        email: requester?.email
                    }))
                }
            }
            const { requestId, decision, submittedAt } = parseInput(
                expert.extend({
                    requestId: z.string().uuid(),
                    decision: z.enum(['approve', 'reject']),
                    submittedAt: z.string().datetime()
                }),
                input
            )
            const expected = { xpertId: expertId, submittedAt }
            const result =
                decision === 'approve'
                    ? await this.marketplace.approveRequest(requestId, undefined, expected)
                    : await this.marketplace.rejectRequest(requestId, undefined, expected)
            return { status: result.status }
        }
        if (action === 'expert-candidates') {
            const { search, skip, groups } = parseInput(
                expert.extend({ ...sharingSearchSchema.shape, groups: z.boolean() }),
                input
            )
            return this.sharing.candidates(expertId, { search, skip }, groups)
        }
        if (action === 'save-expert-sharing') {
            const { add, remove, groups } = parseInput(save, input)
            await this.sharing.saveSelection(expertId, {
                add,
                remove,
                groups: groups ? { groupIds: groups.groupIds, revision: groups.revision } : undefined
            })
            return { saved: true }
        }
        if (action !== 'expert-sharing') throw new ForbiddenException()
        parseInput(expert, input)
        const { capabilities, users, groups, groupRevision } = await this.sharing.get(expertId)
        if (!capabilities.canManageAccess) throw new ForbiddenException()
        return { users, groups, groupRevision, canUseGroups: capabilities.canUseGroups }
    }
}
