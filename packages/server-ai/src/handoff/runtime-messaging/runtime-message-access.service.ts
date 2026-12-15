import { isBackgroundWorker } from '../../xpert-agent/dynamic-subagents/background-strategy'
import { NativeAgentInvocationReader } from '../../agent-invocation/native-invocation-reader'
import { Injectable } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity, UserOrganization } from '@xpert-ai/server-core'
import { CommandBus } from '@nestjs/cqrs'
import { IUser, assistantTaskGroupContext } from '@xpert-ai/contracts'
import {
    AgentInvocation,
    AgentInvocationScope,
    agentInvocationDispatchContextSchema,
    AgentInvocationDispatchContext
} from '@xpert-ai/plugin-sdk'
import { z } from 'zod/v3'
import { AgentInvocationEntity } from '../../agent-invocation/invocation.entity'
import { AgentInvocationFactoryService } from '../../agent-invocation/invocation-factory.service'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { ChatConversationThread } from '../../chat-conversation/conversation-thread.entity'
import { XpertAgentExecution } from '../../xpert-agent-execution/agent-execution.entity'
import { runtimeMessageError } from './runtime-message.errors'
import { AuthorizeGroupTaskCallerCommand } from '../../chat-group/group-project/group-task.commands'

const scopeSchema = z
    .object({
        tenantId: z.string().uuid(),
        organizationId: z.string().uuid(),
        userId: z.string().uuid(),
        workspaceId: z.string().uuid(),
        conversationId: z.string().uuid(),
        projectId: z.string().uuid().optional(),
        parentExecutionId: z.string().uuid(),
        callerAgentKey: z.string().min(1).max(256),
        callerXpertId: z.string().uuid().optional(),
        callerType: z.enum(['xpert', 'project_agent']).optional()
    })
    .strict()

export type AuthorizedRuntimeReply = {
    invocation: AgentInvocation
    dispatch: AgentInvocationDispatchContext
    conversation: ChatConversation
    user: IUser
    parentCreatedAt: string
}

/** Restore the original business actor from current membership, never a serialized token or privileged worker identity. */
@Injectable()
export class RuntimeMessageAccessService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly factory: AgentInvocationFactoryService,
        private readonly commands: CommandBus,
        private readonly native?: NativeAgentInvocationReader
    ) {}

    async withActor<T>(scope: AgentInvocationScope, work: (user: IUser) => Promise<T>): Promise<T> {
        const parsed = scopeSchema.safeParse(scope)
        if (!parsed.success) throw runtimeMessageError('Invalid')
        return this.withControlActor(scope, work)
    }

    /** Control delivery revalidates the original actor; it never restores a bearer token. */
    async withControlActor<T>(
        scope: Pick<AgentInvocationScope, 'tenantId' | 'organizationId' | 'userId'>,
        work: (user: IUser) => Promise<T>
    ): Promise<T> {
        if (
            !scopeSchema
                .pick({ tenantId: true, organizationId: true, userId: true })
                .safeParse({ tenantId: scope.tenantId, organizationId: scope.organizationId, userId: scope.userId })
                .success
        )
            throw runtimeMessageError('Invalid')
        const membership = await this.dataSource.getRepository(UserOrganization).findOne({
            where: {
                tenantId: scope.tenantId,
                organizationId: scope.organizationId,
                userId: scope.userId,
                isActive: true,
                organization: { tenantId: scope.tenantId, isActive: true }
            }
        })
        if (!membership) throw runtimeMessageError('Access')
        const identity = await this.commands.execute(
            new ResolveExecutionIdentityCommand({
                tenantId: scope.tenantId,
                organizationId: scope.organizationId,
                userId: scope.userId,
                kind: 'user'
            })
        )
        return runWithExecutionIdentity(identity, () => work(identity.user))
    }

    /** Owners may inspect delivery failures even when a binding was revoked; this grants no result or runtime access. */
    async withReceiptOwner<T>(
        id: string,
        owner: { tenantId?: string; organizationId?: string; ownerId: string },
        work: (record: AgentInvocationEntity, user: IUser) => Promise<T>
    ): Promise<T> {
        if (!owner.tenantId || !owner.organizationId || !owner.ownerId) throw runtimeMessageError('Access')
        const record = await this.dataSource
            .getRepository(AgentInvocationEntity)
            .findOneBy({ id, tenantId: owner.tenantId, organizationId: owner.organizationId, ownerId: owner.ownerId })
        if (!record || record.invocation.id !== id) throw runtimeMessageError('Access')
        const scope = record.invocation.scope
        if (
            scope.tenantId !== owner.tenantId ||
            scope.organizationId !== owner.organizationId ||
            scope.userId !== owner.ownerId
        )
            throw runtimeMessageError('Access')
        return this.withActor(scope, (user) => work(record, user))
    }

    async withReply<T>(
        id: string,
        owner: { tenantId?: string; organizationId?: string; ownerId: string },
        work: (reply: AuthorizedRuntimeReply) => Promise<T>
    ): Promise<T> {
        return this.withReceiptOwner(id, owner, async (record, user) => {
            const scope = record.invocation.scope
            const parsedDispatch = agentInvocationDispatchContextSchema.safeParse(record.invocation.request.dispatch)
            if (!parsedDispatch.success) throw runtimeMessageError('Invalid')
            const dispatch = parsedDispatch.data
            const recipient = dispatch.replyTo
            if (
                recipient.conversationId !== scope.conversationId ||
                recipient.agentKey !== scope.callerAgentKey ||
                (recipient.type === 'project_agent'
                    ? scope.callerType !== 'project_agent' ||
                      recipient.projectId !== scope.projectId ||
                      Boolean(scope.callerXpertId)
                    : scope.callerType === 'project_agent' || recipient.xpertId !== scope.callerXpertId)
            )
                throw runtimeMessageError('Access')
            const invocation =
                isBackgroundWorker(record.invocation) && record.providerSource.kind === 'builtin' && this.native
                    ? await this.native.inspect(record.invocation)
                    : await this.factory.createCapturedApi(scope).inspect(id)
            const conversation = await this.dataSource.getRepository(ChatConversation).findOneBy({
                id: recipient.conversationId,
                tenantId: scope.tenantId,
                organizationId: scope.organizationId
            })
            const parent = await this.dataSource.getRepository(XpertAgentExecution).findOneBy({
                id: scope.parentExecutionId,
                tenantId: scope.tenantId,
                organizationId: scope.organizationId,
                createdById: scope.userId,
                threadId: recipient.threadId,
                agentKey: recipient.agentKey
            })
            if (
                !conversation ||
                (conversation.purpose !== 'group_assistant_runtime' && conversation.createdById !== scope.userId) ||
                (conversation.projectId ?? undefined) !== scope.projectId ||
                !parent ||
                (recipient.type !== 'project_agent' && parent.xpertId !== recipient.xpertId) ||
                (recipient.type === 'project_agent' && (parent.type !== 'project_agent' || parent.xpertId))
            )
                throw runtimeMessageError('Access')
            if (conversation.purpose === 'group_assistant_runtime') {
                // Group runtime conversations retain their first initiator as creator. Authorize the current
                // caller's actual membership and published Assistants rather than equating creator with owner.
                const group = assistantTaskGroupContext(invocation.request.target)
                await this.commands.execute(new AuthorizeGroupTaskCallerCommand(scope))
                if (group) await this.factory.resolveGroupTarget(scope, group.participantId)
            }
            if (recipient.type === 'project_agent' && conversation.threadId !== recipient.threadId)
                throw runtimeMessageError('Blocked')
            if (conversation.threadId !== recipient.threadId) {
                const branch = await this.dataSource.getRepository(ChatConversationThread).findOneBy({
                    conversationId: conversation.id,
                    threadId: recipient.threadId,
                    tenantId: scope.tenantId,
                    organizationId: scope.organizationId
                })
                if (!branch) throw runtimeMessageError('Access')
            }
            return work({
                invocation,
                dispatch,
                conversation,
                user,
                parentCreatedAt: parent.createdAt?.toISOString() ?? invocation.createdAt
            })
        })
    }
}
