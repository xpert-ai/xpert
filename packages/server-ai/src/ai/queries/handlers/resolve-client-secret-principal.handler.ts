// The principal does not exist yet. Authorize only the persisted binding, never request headers.
// Interactive user grants and conversation membership are rechecked by their guards after Passport.
import { UnauthorizedException } from '@nestjs/common'
import { IQueryHandler, QueryBus, QueryHandler } from '@nestjs/cqrs'
import {
    type IApiPrincipal,
    type IUser,
    SecretTokenBindingType,
    UserType,
    clientSecretGrantSourceSchema
} from '@xpert-ai/contracts'
import { ResolveClientSecretPrincipalQuery, UserService } from '@xpert-ai/server-core'
import { ResolvePublicProjectQuery, publicProjectScopeSchema } from '../../../xpert-project/queries/index'
import { DataSource } from 'typeorm'
import { hasEnterpriseChatApp, hasPublicChatApp } from '../../../xpert/published-access/chat-app-access'

type Binding = ResolveClientSecretPrincipalQuery['credential']

@QueryHandler(ResolveClientSecretPrincipalQuery)
export class ResolveClientSecretPrincipalHandler implements IQueryHandler<ResolveClientSecretPrincipalQuery> {
    constructor(
        private readonly users: UserService,
        private readonly database: DataSource,
        private readonly queries: QueryBus
    ) {}

    async execute({ credential }: ResolveClientSecretPrincipalQuery): Promise<IApiPrincipal | null> {
        const { type, entityId, tenantId, organizationId, metadata } = credential
        switch (type) {
            case SecretTokenBindingType.PUBLIC_WORKBENCH:
            case SecretTokenBindingType.PUBLIC_XPERT:
            case SecretTokenBindingType.PUBLIC:
                return this.publicPrincipal(credential)
            case SecretTokenBindingType.USER_XPERT: {
                const { grantSource } = metadata
                const source = grantSource == null ? null : clientSecretGrantSourceSchema.parse(grantSource)
                const principal = this.assistantPrincipal(credential, await this.user(credential), entityId)
                principal.grantSource = source
                return principal
            }
            case SecretTokenBindingType.ENTERPRISE_XPERT: {
                const { enterpriseH5Scope } = metadata
                const integrationId = enterpriseH5Scope?.integrationId?.trim()
                if (!organizationId || !enterpriseH5Scope?.platform || !integrationId) return null
                const enabled = await hasEnterpriseChatApp(this.database, tenantId, organizationId, entityId, {
                    platform: enterpriseH5Scope.platform,
                    integrationId
                })
                if (!enabled) return null
                const principal = this.assistantPrincipal(credential, await this.user(credential), entityId)
                principal.enterpriseH5Scope = enterpriseH5Scope
                return principal
            }
            case SecretTokenBindingType.USER_CONVERSATION: {
                if (!organizationId) return null
                const user = await this.user(credential)
                if (user.type !== UserType.USER) return null
                return {
                    ...user,
                    principalType: 'client_secret',
                    clientSecretBindingType: type,
                    clientSecretId: credential.id,
                    clientSecretExpiresAt: new Date(credential.expiresAt),
                    resourceScope: { kind: 'conversation', conversationId: entityId },
                    requestedUserId: user.id,
                    requestedOrganizationId: organizationId
                }
            }
            default:
                return null
        }
    }

    private async user(credential: Binding) {
        const user = await this.users.findOneByIdWithinTenant(credential.createdById, credential.tenantId, {
            relations: ['role', 'role.rolePermissions', 'employee']
        })
        if (user.id !== credential.createdById || user.tenantId !== credential.tenantId || user.isActive === false)
            throw new UnauthorizedException()
        return user
    }

    private async publicPrincipal(credential: Binding): Promise<IApiPrincipal | null> {
        const { entityId, tenantId, organizationId } = credential
        if (credential.type === SecretTokenBindingType.PUBLIC_WORKBENCH) {
            const source = clientSecretGrantSourceSchema.safeParse(credential.metadata.grantSource)
            if (!organizationId || !source.success || source.data.kind !== 'project' || !source.data.projectId.trim())
                return null
            if (!(await hasPublicChatApp(this.database, tenantId, organizationId, entityId, true))) return null
            const user = await this.user(credential)
            if (user.type !== UserType.COMMUNICATION) return null
            // A display grant has neither a member role nor chat history. View authorization
            // checks publication and the exact Project/Assistant binding on every read.
            return {
                id: user.id,
                tenantId: user.tenantId,
                type: UserType.COMMUNICATION,
                isActive: true,
                principalType: 'client_secret',
                clientSecretBindingType: credential.type,
                clientSecretId: credential.id,
                clientSecretExpiresAt: new Date(credential.expiresAt),
                requestedOrganizationId: organizationId,
                resourceScope: { kind: 'assistant', xpertId: entityId },
                grantSource: source.data
            }
        }
        if (credential.type === SecretTokenBindingType.PUBLIC_XPERT) {
            if (!(await hasPublicChatApp(this.database, tenantId, organizationId, entityId))) return null
            const user = await this.user(credential)
            if (user.type !== UserType.COMMUNICATION) return null
            return this.assistantPrincipal(credential, user, entityId)
        }

        if (!organizationId) return null
        const result = await this.queries.execute(new ResolvePublicProjectQuery(entityId, tenantId, organizationId))
        const parsed = publicProjectScopeSchema.safeParse(result)
        if (!parsed.success) return null
        const project = parsed.data
        if (
            project.projectId !== entityId ||
            project.tenantId !== tenantId ||
            project.organizationId !== organizationId
        )
            return null
        const user = await this.user(credential)
        if (user.type !== UserType.COMMUNICATION) return null

        // A project visitor never inherits roles, employee details or an Assistant API key.
        const principal: IApiPrincipal = {
            id: user.id,
            tenantId: user.tenantId,
            type: UserType.COMMUNICATION,
            isActive: true,
            principalType: 'client_secret',
            clientSecretBindingType: credential.type,
            clientSecretId: credential.id,
            clientSecretExpiresAt: new Date(credential.expiresAt),
            requestedOrganizationId: organizationId,
            resourceScope: { kind: 'project', projectId: project.projectId }
        }
        return principal
    }

    private assistantPrincipal(credential: Binding, user: IUser, xpertId: string) {
        const principal: IApiPrincipal = {
            ...user,
            resourceScope: { kind: 'assistant', xpertId },
            ownerUserId: user.id,
            requestedUserId: credential.type === SecretTokenBindingType.PUBLIC_XPERT ? null : user.id,
            requestedOrganizationId: credential.organizationId,
            principalType: 'client_secret'
        }
        principal.clientSecretBindingType = credential.type
        principal.clientSecretId = credential.id
        principal.clientSecretExpiresAt = new Date(credential.expiresAt)
        return principal
    }
}
