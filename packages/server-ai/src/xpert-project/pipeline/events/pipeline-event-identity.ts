// Invariant: an interactive delegation retains its persisted audience, grant source and expiry.
// A live human identity alone cannot replace a revoked or expired Assistant credential.
import { Injectable, ForbiddenException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { DataSource, IsNull, MoreThan } from 'typeorm'
import {
    AssertUserXpertGrantQuery,
    ResolveExecutionIdentityCommand,
    runWithExecutionIdentity,
    SecretToken
} from '@xpert-ai/server-core'
import { SecretTokenBindingType, clientSecretGrantSourceSchema, type IApiPrincipal } from '@xpert-ai/contracts'
import { t } from 'i18next'
import type { ProjectAccessActor } from '@xpert-ai/plugin-sdk'
import { runWithCapturedRequestContext } from '../../../shared/request-context'
import { IsPublishedXpertInFamilyQuery } from '../../../xpert/queries'
import type { PipelineOrigin } from './pipeline-origin'

@Injectable()
export class PipelineEventIdentity {
    constructor(
        private readonly db: DataSource,
        private readonly commands: CommandBus,
        private readonly queries: QueryBus
    ) {}
    async run<T>(actor: ProjectAccessActor, origin: PipelineOrigin, task: () => Promise<T>) {
        const identity = await this.commands.execute(new ResolveExecutionIdentityCommand({ kind: 'user', ...actor }))
        if (!origin.credentialRef) return runWithExecutionIdentity(identity, task)
        const denied = () => new ForbiddenException(t('server-ai:Error.PipelineOriginUnavailable'))
        // Never load the credential material. Only its ownership, audience and current lifetime are relevant.
        const token = await this.db.getRepository(SecretToken).findOne({
            where: {
                id: origin.credentialRef,
                tenantId: actor.tenantId,
                organizationId: actor.organizationId ?? IsNull(),
                createdById: actor.userId,
                type: SecretTokenBindingType.USER_XPERT,
                validUntil: MoreThan(new Date())
            },
            select: { id: true, entityId: true, grantSource: true, validUntil: true }
        })
        if (!token?.entityId || !origin.assistant) throw denied()
        const principal: IApiPrincipal = {
            ...identity.user,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            clientSecretId: token.id,
            resourceScope: { kind: 'assistant', xpertId: token.entityId },
            grantSource: token.grantSource ? clientSecretGrantSourceSchema.parse(token.grantSource) : null,
            ownerUserId: actor.userId,
            requestedUserId: actor.userId,
            requestedOrganizationId: actor.organizationId
        }
        return runWithCapturedRequestContext(
            {
                user: principal,
                headers: {
                    'tenant-id': actor.tenantId,
                    'x-scope-level': actor.organizationId ? 'organization' : 'tenant',
                    ...(actor.organizationId ? { 'organization-id': actor.organizationId } : {})
                }
            },
            async () => {
                if (
                    token.entityId !== origin.assistant.xpertId &&
                    !(await this.queries.execute(
                        new IsPublishedXpertInFamilyQuery(origin.assistant.xpertId, token.entityId)
                    ))
                )
                    throw denied()
                await this.queries.execute(new AssertUserXpertGrantQuery())
                return task()
            }
        )
    }
}
