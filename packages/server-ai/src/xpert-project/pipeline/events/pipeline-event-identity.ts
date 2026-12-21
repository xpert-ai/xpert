// Lifecycle callbacks retain the original Assistant audience and grant, never the interactive session's
// authority to initiate another run.
import { Injectable, ForbiddenException, HttpException } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import {
    AssertUserXpertGrantQuery,
    ResolveExecutionIdentityCommand,
    runWithExecutionIdentity
} from '@xpert-ai/server-core'
import { SecretTokenBindingType, type IApiPrincipal } from '@xpert-ai/contracts'
import { t } from 'i18next'
import type { ProjectAccessActor } from '@xpert-ai/plugin-sdk'
import { runWithCapturedRequestContext } from '../../../shared/request-context'
import { IsPublishedXpertInFamilyQuery } from '../../../xpert/queries'
import { AssertProjectAssistantAccessCommand } from '../../commands/assert-project-assistant-access.command'
import type { PipelineOrigin } from './pipeline-origin'

type Rejection =
    | 'origin_unavailable'
    | 'actor_unavailable'
    | 'grant_unavailable'
    | 'audience_changed'
    | 'project_assistant_unavailable'

export class PipelineCallbackDenied extends ForbiddenException {
    constructor(readonly reason: Rejection) {
        super(t('server-ai:Error.PipelineOriginUnavailable'))
    }
}

async function authorize<T>(reason: Rejection, check: () => Promise<T>) {
    try {
        return await check()
    } catch (err) {
        if (err instanceof HttpException && [401, 403, 404].includes(err.getStatus()))
            throw new PipelineCallbackDenied(reason)
        throw err
    }
}

@Injectable()
export class PipelineEventIdentity {
    constructor(
        private readonly commands: CommandBus,
        private readonly queries: QueryBus
    ) {}

    async run<T>(actor: ProjectAccessActor, origin: PipelineOrigin, projectId: string, task: () => Promise<T>) {
        const { callback, assistant } = origin
        if (!assistant || !callback || actor.userId !== origin.userId || callback.projectId !== projectId)
            throw new PipelineCallbackDenied('origin_unavailable')
        const identity = await authorize('actor_unavailable', () =>
            this.commands.execute(new ResolveExecutionIdentityCommand({ kind: 'user', ...actor }))
        )
        if (callback.kind === 'user') return runWithExecutionIdentity(identity, task)

        const { audience, source } = callback
        if (source.kind === 'project' && source.projectId !== projectId)
            throw new PipelineCallbackDenied('origin_unavailable')
        // Preserve USER_XPERT audience restrictions in the existing delegation adapter. A callback
        // carries no usable session ID, API key or expiry and cannot establish another delegation.
        const principal: IApiPrincipal = {
            ...identity.user,
            principalType: 'client_secret',
            clientSecretBindingType: SecretTokenBindingType.USER_XPERT,
            clientSecretId: null,
            resourceScope: { kind: 'assistant', xpertId: audience },
            grantSource: source,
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
                    audience !== assistant.xpertId &&
                    !(await this.queries.execute(new IsPublishedXpertInFamilyQuery(assistant.xpertId, audience)))
                )
                    throw new PipelineCallbackDenied('audience_changed')
                await authorize('grant_unavailable', () => this.queries.execute(new AssertUserXpertGrantQuery()))
                await authorize('project_assistant_unavailable', () =>
                    this.commands.execute(
                        new AssertProjectAssistantAccessCommand(callback.projectId, assistant.xpertId)
                    )
                )
                return task()
            }
        )
    }
}
