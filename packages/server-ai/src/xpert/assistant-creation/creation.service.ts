import { ChatMessage } from '../../chat-message/chat-message.entity'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity } from '@xpert-ai/server-core'
import type { ConversationHost } from '../../chat-conversation/conversation-turn'
import { trial, proposeCollaboration } from './collaboration'
import { targetRef } from './reference'
import type { Xpert } from '../xpert.entity'
import { review } from './approval'
import { managedTemplates } from './policy'
import { capabilityTemplateId } from '../../xpert-template/capabilities/template-capability-reference'
import { parseCapabilityTemplateDraft } from '../../xpert-template/capabilities/template-draft'
import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { type TemplateInstallation, type IXpertWorkspace } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { DataSource } from 'typeorm'
import { z } from 'zod'
import {
    CreateTemplateInstallationCommand,
    RetryTemplateInstallationCommand
} from '../../plugin-resource/commands/index'
import {
    GetTemplateInstallationQuery,
    PreviewTemplateInstallationQuery,
    type TemplateInstallationPreview,
    GetInstalledAssistantStatusQuery
} from '../../plugin-resource/queries/index'
import { AssistantCapabilityService } from '../../xpert-template/capabilities/assistant-capability.service'
import { XpertTemplateService } from '../../xpert-template/xpert-template.service'
import { BLANK_ASSISTANT_TEMPLATE_ID } from '../../xpert-template/capabilities/blank-assistant-template'
import { EnsurePersonalDefaultWorkspaceCommand } from '../../xpert-workspace/commands/ensure-personal-default-workspace.command'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { XpertService } from '../xpert.service'
import { PublishedXpertAccessService } from '../published-access/published-xpert-access.service'
import { XpertPublishCommand } from '../commands/publish.command'
import { draftRevision } from '../shared/draft-revision'
import { installationKey, sourcePrefix, assertCreationPermissions, authorizeCreation, type Origin } from './actor'
import {
    creationCapabilities,
    createInput,
    privateSpace,
    safeGraph,
    type CreationPolicy,
    type CreateInput,
    type lookup
} from './policy'

/** Per-invocation inputs to asEditor. Keep the live execution ID separate from the compiled host scope. */
export type CreationCall = {
    host: ConversationHost
    executionId: string
    settings: CreationPolicy
}

/**
 * Creation scope for one authorized operation. The message anchors retries and the origin scopes receipt lookups.
 */
export type Context = {
    origin: Origin
    message?: string
    conversationId?: string
    executionId?: string
    settings: CreationPolicy
}

/**
 * Coordinate persistent creation through template installation. Installation, connection authorization
 * and publication can finish separately, so report the current outcome from the saved receipt.
 */
@Injectable()
export class CreationService {
    constructor(
        private readonly database: DataSource,
        private readonly commands: CommandBus,
        private readonly workspaces: XpertWorkspaceAccessService,
        private readonly capabilities: AssistantCapabilityService,
        private readonly templates: XpertTemplateService,
        private readonly queries: QueryBus,
        private readonly xperts: XpertService,
        private readonly published: PublishedXpertAccessService
    ) {}
    /** Only the opt-in creation tools of a directly authorized creator may act for
     * its human editor. Resolve the editor afresh. Never reuse an owner, API-key
     * principal, project delegation or a user object from checkpoint state. */
    async asEditor<T>(
        { host, executionId, settings }: CreationCall,
        operation: (context: Context) => Promise<T>
    ): Promise<T> {
        const origin = authorizeCreation(host, executionId)
        const ctx: Context = {
            origin,
            message: host.inputMessageId,
            conversationId: host.conversationId,
            executionId,
            settings
        }
        if (!RequestContext.currentApiPrincipal()) return operation(ctx)
        const { tenantId, organizationId, userId, creator } = origin
        await this.published.getAccessiblePublishedXpertForCurrentUser(creator)
        await this.xperts.assertCanAuthorById(creator)
        const editor = await this.commands.execute(
            new ResolveExecutionIdentityCommand({ tenantId, organizationId, userId, kind: 'user' })
        )
        // The delegated session must still be valid after the asynchronous lookups.
        authorizeCreation(host, executionId)
        return runWithExecutionIdentity(editor, async () => {
            assertCreationPermissions()
            await this.xperts.assertCanAuthorById(creator)
            return operation(ctx)
        })
    }
    private async spaces({ origin }: Context) {
        return (await this.workspaces.findAccessibleWorkspaces({ createdAt: 'ASC' }, { purpose: 'authoring' })).filter(
            (w) => w.organizationId === origin.organizationId && w.tenantId === origin.tenantId
        )
    }

    /**
     * Serialize first-time workspace provisioning per user and organization when concurrent calls find no default.
     */
    private async personal(ctx: Context) {
        const w = (await this.spaces(ctx)).find((w) => privateSpace(w, ctx.origin.userId))
        if (w) return w
        const { tenantId, organizationId, userId } = ctx.origin
        return this.database.transaction(async (manager) => {
            await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
                JSON.stringify([tenantId, organizationId, userId])
            ])
            return this.commands.execute(new EnsurePersonalDefaultWorkspaceCommand('Personal'))
        })
    }
    private async setup(input: z.input<typeof lookup>, workspaceId?: string) {
        const language = RequestContext.getLanguageCode()
        const template = await this.templates.getTemplateDetail(input.template ?? BLANK_ASSISTANT_TEMPLATE_ID, language)
        return this.capabilities.setup(template, language, input.capabilities ?? [], undefined, undefined, workspaceId)
    }

    /**
     * Preview permitted models and reusable assistants without provisioning a workspace or starting an installation.
     */
    async options(ctx: Context, input: z.input<typeof lookup>) {
        const spaces = await this.spaces(ctx)
        const w =
            input.destination && input.destination !== 'personal'
                ? spaces.find((w) => w.id === input.destination)
                : spaces.find((w) => privateSpace(w, ctx.origin.userId))
        if (input.destination && input.destination !== 'personal' && !w) throw new ForbiddenException()
        const setup = await this.setup(input, w?.id)
        const skip = ((input.page ?? 1) - 1) * 12
        const list = await this.published.findAccessiblePublishedCatalog({ search: input.search, take: 12, skip })
        return {
            mode: ctx.settings.mode,
            personalPublish: ctx.settings.personalPublish,
            templates: managedTemplates,
            workspaces: spaces.slice(skip, skip + 12).map(({ id, name }) => ({ id, name })),
            destination: 'personal',
            capabilities: [...creationCapabilities],
            canInstall: setup.canInstall,
            reason: setup.reason,
            recommended: setup.defaultModelId,
            models: setup.models.slice(skip, skip + 12).map((m) => ({ id: m.id, model: m.copilotModel.model })),
            existing: list.map(({ id, title, slug }) => ({
                id,
                title,
                chat: '/chat/x/' + encodeURIComponent(slug || id) + '/c',
                targetRef:
                    ctx.settings.mode === 'advanced' && id !== ctx.origin.creator
                        ? targetRef(ctx.origin, id)
                        : undefined
            }))
        }
    }

    /** Recover the message ID for installationKey when approval resumes without a new user message. */
    private async inputMessage(ctx: Context) {
        if (ctx.message) return ctx.message
        // A HITL resume has no new human input. Use the persisted parent of this
        // exact AI execution, never a model argument, tool call ID or latest turn.
        if (!ctx.conversationId || !ctx.executionId) throw new ForbiddenException('Missing original creation turn')
        const { tenantId, organizationId, userId } = ctx.origin
        const original = await this.database
            .getRepository(ChatMessage)
            .createQueryBuilder('answer')
            .innerJoin('answer.parent', 'human')
            .select('human.id', 'id')
            .where('answer."executionId" = :executionId AND answer."conversationId" = :conversationId', {
                executionId: ctx.executionId,
                conversationId: ctx.conversationId
            })
            .andWhere('human."conversationId" = answer."conversationId" AND human.createdById = :userId', { userId })
            .andWhere('answer.tenantId = :tenantId AND human.tenantId = :tenantId', { tenantId })
            .andWhere('answer.organizationId = :organizationId AND human.organizationId = :organizationId', {
                organizationId
            })
            .andWhere('answer.role = :ai AND human.role = :human', { ai: 'ai', human: 'human' })
            .limit(2)
            .getRawMany<{ id: string }>()
        if (original.length !== 1) throw new ForbiddenException('Original creation turn unavailable')
        return original[0].id
    }

    /**
     * Install a draft under a stable per-message key. A request for a ready assistant can publish
     * only after the personal workspace, model, draft and current policy pass their checks.
     */
    async create(ctx: Context, raw: CreateInput) {
        const input = createInput.parse(raw)
        const personal = !input.destination || input.destination === 'personal'
        const managed = !!input.template && input.template !== BLANK_ASSISTANT_TEMPLATE_ID
        if (managed && input.capabilities?.length)
            throw new BadRequestException('Select the base template without additional capabilities.')
        const spaces = await this.spaces(ctx)
        const selected = personal
            ? spaces.find((w) => privateSpace(w, ctx.origin.userId))
            : spaces.find((w) => w.id === input.destination)
        if (!selected && !personal) throw new ForbiddenException()
        const setup = await this.setup(input, selected?.id)
        const id = !input.model || input.model === 'recommended' ? setup.defaultModelId : input.model
        const model = setup.models.find((m) => m.id === id)
        if (!setup.canInstall || !model)
            throw new BadRequestException(setup.reason || 'Choose a model from get_assistant_creation_options')
        let approved: TemplateInstallationPreview | undefined
        if (managed || !personal) {
            const source = await this.templates.getTemplateDetail(
                capabilityTemplateId(input.template ?? BLANK_ASSISTANT_TEMPLATE_ID, input.capabilities ?? []),
                RequestContext.getLanguageCode()
            )
            const draft = parseCapabilityTemplateDraft(source.export_data)
            if (!safeGraph(draft)) throw new ForbiddenException('This template requires manual installation.')
            approved = await this.queries.execute(new PreviewTemplateInstallationQuery(source, selected?.id))
            const { reviewDigest, ...proposal } = input
            const decision = await review(
                ctx.origin,
                'create_assistant',
                {
                    ...proposal,
                    workspace: selected?.id ?? 'personal',
                    model: model.id,
                    ...approved,
                    publication: 'draft'
                },
                reviewDigest
            )
            if (decision) return decision
        }
        const message = await this.inputMessage(ctx)
        const workspace: IXpertWorkspace = selected ?? (await this.personal(ctx))
        if (personal && !privateSpace(workspace, ctx.origin.userId)) throw new ForbiddenException()
        const request = new CreateTemplateInstallationCommand(
            {
                workspaceId: workspace.id,
                idempotencyKey: installationKey(ctx.origin, message, input.item ?? 1),
                templateId: input.template ?? BLANK_ASSISTANT_TEMPLATE_ID,
                capabilities: input.capabilities ?? [],
                publish: false,
                basic: {
                    title: input.title,
                    description: input.description,
                    prompt: managed ? undefined : input.instructions,
                    workspaceDataScope: 'user',
                    ...((!input.model || input.model === 'recommended') && setup.defaultModelRole
                        ? {}
                        : {
                              copilotModel: { copilotId: model.copilotModel.copilotId, model: model.copilotModel.model }
                          })
                }
            },
            approved
        )
        let result = await this.commands.execute(request)
        for (let n = 0; n < 24 && result.status === 'running'; n++) {
            await new Promise((resolve) => setTimeout(resolve, 250))
            result = (await this.queries.execute(new GetTemplateInstallationQuery(result.id, sourcePrefix(ctx.origin))))
                .receipt
        }
        if (
            !managed &&
            personal &&
            input.requestedOutcome === 'ready' &&
            ctx.settings.personalPublish &&
            ctx.settings.mode === 'simple' &&
            result.status === 'succeeded' &&
            result.assistantId &&
            !result.pendingAuthInstallationIds?.length
        ) {
            const target = await this.target(ctx, result.assistantId)
            const main = target.draft?.nodes.find((n) => n.key === target.draft.team.agent?.key)
            if (
                !target.publishAt &&
                main?.type === 'agent' &&
                main.entity.prompt === input.instructions &&
                target.workspaceId === workspace.id &&
                safeGraph(target.draft)
            ) {
                await this.publish(ctx, target.id, draftRevision(target))
            }
        }
        return this.describe(ctx, result)
    }

    /** Check authoring access to the assistant and its workspace within the original organization. */
    async target(ctx: Context, id: string) {
        await this.xperts.assertCanAuthorById(id)
        const row = await this.xperts.findOneByIdWithinTenant(id, {
            relations: ['agent', 'agent.copilotModel', 'copilotModel', 'tags']
        })
        if (
            row.tenantId !== ctx.origin.tenantId ||
            row.organizationId !== ctx.origin.organizationId ||
            row.active === false ||
            !row.workspaceId
        )
            throw new ForbiddenException()
        await this.workspaces.assertCanAuthor(row.workspaceId)
        return row
    }

    /** Only an installation from this creator and thread can authorize publication or collaboration. */
    async createdHere(ctx: Context, assistantId: string) {
        const status = await this.queries.execute(
            new GetInstalledAssistantStatusQuery(assistantId, sourcePrefix(ctx.origin))
        )
        return status?.pendingAuthorizations === 0
    }

    /**
     * Validate the private draft before publishing. Pass the reviewed revision through to the publish command
     * so an intervening edit cannot be published by a stale call.
     */
    async publish(ctx: Context, id: string, revision: string) {
        if (!(await this.createdHere(ctx, id)))
            throw new ForbiddenException('Review and publish existing assistants in their settings.')
        const row = await this.target(ctx, id)
        const { workspace } = await this.workspaces.assertCanAuthor(row.workspaceId, { relations: ['members'] })
        if (
            !ctx.settings.personalPublish ||
            !privateSpace(workspace, ctx.origin.userId) ||
            row.options?.pendingPublication ||
            !row.draft ||
            !safeGraph(row.draft)
        )
            throw new ForbiddenException('Review publication in Assistant settings.')
        const issues = await this.xperts.validate(row.draft, {
            tenantId: row.tenantId,
            organizationId: row.organizationId,
            xpertId: row.id,
            creatorId: row.createdById
        })
        if (issues.some((c) => c.level === 'error'))
            throw new BadRequestException('Resolve graph validation errors before publication.')
        await this.commands.execute(
            new XpertPublishCommand(
                id,
                false,
                undefined,
                'Created by assistant',
                undefined,
                undefined,
                false,
                undefined,
                undefined,
                revision
            )
        )
    }

    /** Resolve a receipt within the original user and thread scope. A plain lookup never retries installation. */
    async get(ctx: Context, id: string, retry = false, reviewDigest?: string, addCollaborator = false) {
        const prefix = sourcePrefix(ctx.origin)
        const { receipt: result, review: attempt } = await this.queries.execute(
            new GetTemplateInstallationQuery(id, prefix)
        )
        if (addCollaborator) {
            if (
                retry ||
                result.status !== 'succeeded' ||
                !result.assistantId ||
                !(await this.createdHere(ctx, result.assistantId))
            )
                throw new ForbiddenException()
            const creator = await this.target(ctx, ctx.origin.creator)
            return proposeCollaboration(
                ctx.origin,
                creator,
                result.assistantId,
                reviewDigest,
                this.published,
                this.xperts
            )
        }
        if (retry && result.retryable) {
            const decision = await review(
                ctx.origin,
                'retry_assistant_installation',
                { id, workspace: result.workspaceId, ...attempt },
                reviewDigest
            )
            if (decision) return decision
            return this.describe(
                ctx,
                await this.commands.execute(new RetryTemplateInstallationCommand(id, prefix, attempt))
            )
        }
        return this.describe(ctx, result)
    }

    /** Return progress until the target is available, then verify access before disclosing its details. */
    async describe(ctx: Context, result: TemplateInstallation) {
        const { id: receipt, status, stage, retryable, assistantId, error } = result
        const base = { receipt, status, stage, retryable, error }
        if (status !== 'succeeded' || !assistantId || result.assistantAvailability !== 'available') return base
        const row = await this.target(ctx, assistantId)
        const connections = await this.queries.execute(
            new GetInstalledAssistantStatusQuery(assistantId, sourcePrefix(ctx.origin))
        )
        if (!connections) throw new ForbiddenException()
        const pending = connections.pendingAuthorizations
        return {
            ...base,
            ...(await this.summary(ctx, row, pending)),
            configureConnections: pending ? '/xpert/w/' + result.workspaceId + '/connectors' : undefined
        }
    }

    /** Offer a chat link only when publication, required connections and current access allow it. */
    async summary(ctx: Context, row: Xpert, pending: number) {
        const assistantId = row.id
        const ready =
            !pending &&
            !!row.publishAt &&
            !row.options?.pendingPublication &&
            (await this.published.accessiblePublishedIds([assistantId])).has(assistantId)
        return {
            targetRef: ctx.settings.mode === 'advanced' ? targetRef(ctx.origin, assistantId) : undefined,
            assistantId,
            title: row.title,
            revision: draftRevision(row),
            pendingAuthorizations: pending,
            outcome: pending
                ? 'authorization-required'
                : row.options?.pendingPublication
                  ? 'resume-publication'
                  : ready
                    ? 'ready'
                    : row.publishAt
                      ? 'unavailable'
                      : 'draft',
            settings: '/chat/assistant-settings/' + assistantId,
            chat: ready ? trial(row) : undefined
        }
    }
}
