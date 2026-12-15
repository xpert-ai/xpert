import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { type TemplateInstallation, type IXpertWorkspace } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { DataSource } from 'typeorm'
import { z } from 'zod'
import { CreateTemplateInstallationCommand } from '../../plugin-resource/commands/index'
import { GetTemplateInstallationQuery } from '../../plugin-resource/queries/index'
import { AssistantCapabilityService } from '../../xpert-template/capabilities/assistant-capability.service'
import { XpertTemplateService } from '../../xpert-template/xpert-template.service'
import { BLANK_ASSISTANT_TEMPLATE_ID } from '../../xpert-template/capabilities/blank-assistant-template'
import { EnsurePersonalDefaultWorkspaceCommand } from '../../xpert-workspace/commands/ensure-personal-default-workspace.command'
import { XpertWorkspaceAccessService } from '../../xpert-workspace/workspace-access.service'
import { XpertService } from '../xpert.service'
import { PublishedXpertAccessService } from '../published-access/published-xpert-access.service'
import { XpertPublishCommand } from '../commands/publish.command'
import { draftRevision } from '../shared/draft-revision'
import { installationKey, sourcePrefix, type Origin } from './actor'
import { createInput, privateSpace, safeGraph, type CreationPolicy, type CreateInput, type lookup } from './policy'

/**
 * Creation scope for one authorized operation. The message anchors retries and the origin scopes receipt lookups.
 */
export type Context = { origin: Origin; message: string; settings: CreationPolicy }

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
        const w = (await this.spaces(ctx)).find((w) => privateSpace(w, ctx.origin.userId))
        const setup = await this.setup(input, w?.id)
        const skip = ((input.page ?? 1) - 1) * 12
        const list = await this.published.findAccessiblePublishedCatalog({ search: input.search, take: 12, skip })
        return {
            mode: ctx.settings.mode,
            personalPublish: ctx.settings.personalPublish,
            templates: [BLANK_ASSISTANT_TEMPLATE_ID],
            destination: 'personal',
            capabilities: ['request-user-input'],
            canInstall: setup.canInstall,
            reason: setup.reason,
            recommended: setup.defaultModelId,
            models: setup.models.slice(skip, skip + 12).map((m) => ({ id: m.id, model: m.copilotModel.model })),
            existing: list.map(({ id, title }) => ({ id, title }))
        }
    }

    /**
     * Install a draft under a stable per-message key. A request for a ready assistant can publish
     * only after the personal workspace, model, draft and current policy pass their checks.
     */
    async create(ctx: Context, raw: CreateInput) {
        const input = createInput.parse(raw)
        const workspace: IXpertWorkspace = await this.personal(ctx)
        if (!privateSpace(workspace, ctx.origin.userId)) throw new ForbiddenException()
        const setup = await this.setup(input, workspace.id)
        const id = !input.model || input.model === 'recommended' ? setup.defaultModelId : input.model
        const model = setup.models.find((m) => m.id === id)
        if (!setup.canInstall || !model)
            throw new BadRequestException(setup.reason || 'Choose a model from get_assistant_creation_options')
        const request = new CreateTemplateInstallationCommand({
            workspaceId: workspace.id,
            idempotencyKey: installationKey(ctx.origin, ctx.message, input.item ?? 1),
            templateId: input.template ?? BLANK_ASSISTANT_TEMPLATE_ID,
            capabilities: input.capabilities ?? [],
            publish: false,
            basic: {
                title: input.title,
                description: input.description,
                prompt: input.instructions,
                workspaceDataScope: 'user',
                copilotModel: { copilotId: model.copilotModel.copilotId, model: model.copilotModel.model }
            }
        })
        let result = await this.commands.execute(request)
        for (let n = 0; n < 24 && result.status === 'running'; n++) {
            await new Promise((resolve) => setTimeout(resolve, 250))
            result = await this.queries.execute(new GetTemplateInstallationQuery(result.id, sourcePrefix(ctx.origin)))
        }
        if (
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

    /**
     * Validate the private draft before publishing. Pass the reviewed revision through to the publish command
     * so an intervening edit cannot be published by a stale call.
     */
    async publish(ctx: Context, id: string, revision: string) {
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
    async get(ctx: Context, id: string) {
        const result = await this.queries.execute(new GetTemplateInstallationQuery(id, sourcePrefix(ctx.origin)))
        return this.describe(ctx, result)
    }

    /** Return progress until the target is available, then verify access before disclosing its details. */
    async describe(ctx: Context, result: TemplateInstallation) {
        const { id: receipt, status, stage, retryable, assistantId, error } = result
        const base = { receipt, status, stage, retryable, error }
        if (status !== 'succeeded' || !assistantId || result.assistantAvailability !== 'available') return base
        const row = await this.target(ctx, assistantId)
        const pending = result.pendingAuthInstallationIds?.length ?? 0
        const ready =
            !pending &&
            !!row.publishAt &&
            !row.options?.pendingPublication &&
            (await this.published.accessiblePublishedIds([assistantId])).has(assistantId)
        return {
            ...base,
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
            chat: ready ? '/chat/x/' + encodeURIComponent(row.slug || assistantId) + '/c' : undefined
        }
    }
}
