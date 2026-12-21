import { BadRequestException, Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { UserType } from '@xpert-ai/contracts'
import {
    WorkspaceAccessRuntimeCapability,
    type WorkspaceAccessApi,
    type WorkspaceRuntimeContext,
    type WorkspaceMember
} from '@xpert-ai/plugin-sdk'
import { UserOrganization } from '@xpert-ai/server-core'
import { In, Repository } from 'typeorm'
import { t } from 'i18next'
import { RuntimeCapabilityProvider } from '../../shared/runtime/runtime-capability-provider.decorator'
import { WorkspaceRuntimeAccessService } from './workspace-runtime-access.service'

@Injectable()
@RuntimeCapabilityProvider(WorkspaceAccessRuntimeCapability)
export class WorkspaceAccessRuntimeService implements WorkspaceAccessApi {
    constructor(
        private readonly access: WorkspaceRuntimeAccessService,
        @InjectRepository(UserOrganization) private readonly memberships: Repository<UserOrganization>
    ) {}

    current(input: WorkspaceRuntimeContext = {}) {
        return this.resolve(input, 'read')
    }
    assertEdit(input: WorkspaceRuntimeContext = {}) {
        return this.resolve(input, 'write')
    }
    assertManage(input: WorkspaceRuntimeContext = {}) {
        return this.resolve(input, 'manage')
    }
    private resolve(input: WorkspaceRuntimeContext, operation: 'read' | 'write' | 'manage') {
        return this.access.run(input, operation, async ({ workspaceId, capabilities }) => ({
            workspaceId,
            canRead: capabilities.canRead,
            canEdit: capabilities.canWrite,
            canManage: capabilities.canManage
        }))
    }

    listMembers(input: WorkspaceRuntimeContext & { page?: number; pageSize?: number } = {}) {
        return this.access.run(input, 'read', async ({ actor, workspace }) => {
            const { tenantId, organizationId } = actor
            const { page = 1, pageSize: requested = 20 } = input
            if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(requested))
                throw new BadRequestException(t('server-ai:Error.WorkspacePageInvalid'))
            const pageSize = Math.min(Math.max(requested, 1), 100)
            const ids = new Set((workspace.members ?? []).map((member) => member.id))
            if (workspace.ownerId) ids.add(workspace.ownerId)
            const skip = (page - 1) * pageSize
            const rows =
                skip >= ids.size
                    ? []
                    : await this.memberships.find({
                          where: {
                              tenantId,
                              organizationId,
                              userId: In([...ids]),
                              isActive: true,
                              user: { tenantId, isActive: true, type: UserType.USER }
                          },
                          relations: { user: true },
                          select: {
                              id: true,
                              userId: true,
                              user: { id: true, firstName: true, lastName: true, username: true, email: true }
                          },
                          order: { userId: 'ASC' },
                          skip,
                          take: pageSize + 1
                      })
            const items: WorkspaceMember[] = rows.slice(0, pageSize).map(({ user, userId }) => ({
                userId,
                displayName:
                    [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username || user.email || userId,
                ...(user.email ? { email: user.email } : {}),
                role: userId === workspace.ownerId ? 'owner' : 'member'
            }))
            return { items, page, pageSize, hasMore: rows.length > pageSize }
        })
    }
}
