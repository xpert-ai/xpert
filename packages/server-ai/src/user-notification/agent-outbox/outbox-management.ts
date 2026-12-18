import { Injectable } from '@nestjs/common'
import { DataSource, EntityManager } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { AIPermissionsEnum, PermissionsEnum, type XpertResolvedViewHostContext } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { PublishedXpertAccessService } from '../../xpert/published-access/index'
import { notificationError } from '../notification.errors'
import { OutputPreferences } from '../output/output-preferences'
import { hasPublishedOutbox } from './agent-outbox.service'
import { assistantScope, OutboxCatalog, type AssistantScope } from './outbox-catalog'
import { OutboxRevision, OutboxType } from './outbox.entities'
import { OutboxHistory } from './outbox-history'
import { authorizedActor, ruleLock, RoutedOutbox, type TriggerScope } from './routed-outbox'
import {
    OUTBOX_FEATURE,
    isProjectTarget,
    outboxKind,
    outboxMutation,
    outboxQuery,
    ruleSchema,
    type OutboxAction,
    type OutboxRule
} from './rules.schema'

export function supportsOutbox(ctx: XpertResolvedViewHostContext) {
    return (
        ctx.hostType === 'agent' &&
        !!ctx.hostId &&
        !!ctx.organizationId &&
        !!ctx.userId &&
        !!ctx.tenantId &&
        ctx.assistant?.organizationId === ctx.organizationId &&
        ctx.assistant.currentId === ctx.hostId &&
        authorizedActor(
            { tenantId: ctx.tenantId, organizationId: ctx.organizationId, userId: ctx.userId },
            ctx.hostId
        ) &&
        !!ctx.capabilities?.features?.includes(OUTBOX_FEATURE)
    )
}
function pendingSQL() {
    return `"tenantId"=$1 AND "organizationId"=$2 AND kind=$3 AND state='pending' AND "attemptId" IS NULL`
}
async function pending(tx: EntityManager, scope: AssistantScope, type: Pick<OutboxType, 'id'>, cancel: boolean) {
    const rows: { count: number }[] = await tx.query(
        cancel
            ? `WITH affected AS (UPDATE agent_output_delivery SET state='cancelled',reason='rule_changed'
          WHERE ${pendingSQL()} RETURNING 1) SELECT count(*)::int FROM affected`
            : `SELECT count(*)::int FROM agent_output_delivery WHERE ${pendingSQL()}`,
        [scope.tenantId, scope.organizationId, outboxKind(type.id)]
    )
    return rows[0].count
}

@Injectable()
export class OutboxManagement {
    constructor(
        private readonly db: DataSource,
        private readonly catalog: OutboxCatalog,
        private readonly history: OutboxHistory,
        private readonly published: PublishedXpertAccessService,
        private readonly routed: RoutedOutbox,
        private readonly preferences: OutputPreferences
    ) {}

    private async access(ctx: XpertResolvedViewHostContext) {
        if (!supportsOutbox(ctx)) throw notificationError('denied')
        const scope = {
            tenantId: ctx.tenantId,
            organizationId: ctx.organizationId,
            assistantId: ctx.hostId,
            userId: ctx.userId
        }
        const assistant = RequestContext.currentApiPrincipal()
            ? await this.published.getAccessiblePublishedXpert(scope.assistantId, { relations: ['agent'] })
            : await this.published.getPublishedXpertInTenant(scope.assistantId, { relations: ['agent'] })
        if (
            assistant.organizationId !== scope.organizationId ||
            assistant.tenantId !== scope.tenantId ||
            assistant.id !== scope.assistantId ||
            !hasPublishedOutbox(assistant) ||
            !(await this.catalog.member(scope))
        )
            throw notificationError('denied')
        // Host permissions have already been narrowed by the Assistant authoring policy.
        const admin =
            !ctx.runtimeScope?.projectId &&
            !!ctx.workspaceId &&
            assistant.workspaceId === ctx.workspaceId &&
            ctx.permissions?.includes(AIPermissionsEnum.XPERT_EDIT) === true &&
            RequestContext.hasPermission(AIPermissionsEnum.XPERT_EDIT, false) &&
            RequestContext.hasPermission(PermissionsEnum.ORG_USERS_VIEW, false)
        return { scope, admin }
    }

    async query(ctx: XpertResolvedViewHostContext, raw: unknown) {
        const { scope, admin } = await this.access(ctx)
        const parsed = outboxQuery.safeParse(raw ?? {})
        if (!parsed.success) throw notificationError('invalid')
        const q = parsed.data
        const where = assistantScope(scope, scope.assistantId)
        if (q.section === 'home') {
            const channels = admin ? await this.preferences.channelOptions(scope) : []
            return { item: { admin, channels } }
        }
        if (q.section === 'records') return this.history.list(scope, admin, q)
        if (q.section === 'receipt') {
            const result = await this.history.details(scope, admin, q.id)
            if (!admin) return result
            const { item } = result
            const ids = new Set([item.actorId, ...item.attempts.flatMap((a) => ('userId' in a ? [a.userId] : []))])
            const directory = await this.catalog.directory(scope, '', [...ids])
            const names = new Map(directory.filter((d) => d.kind === 'user').map((d) => [d.id, d.name]))
            return {
                item: {
                    ...item,
                    actorName: names.get(item.actorId),
                    attempts: item.attempts.map((a) => ('userId' in a ? { ...a, userName: names.get(a.userId) } : a))
                }
            }
        }
        if (!admin) throw notificationError('denied')
        if (q.section === 'directory') return { items: await this.catalog.directory(scope, q.search) }
        if (q.section === 'projects') {
            const projects = await this.catalog.projects(scope, scope.assistantId)
            return { items: projects.map(({ id, name }) => ({ id, name })) }
        }
        if (q.section === 'history') {
            if (!q.id) throw notificationError('invalid')
            const items = await this.db.manager.find(OutboxRevision, {
                where: { ...where, typeId: q.id },
                order: { createdAt: 'DESC' },
                take: 30
            })
            return {
                items: items.map(({ version, operation, createdAt, actorId, snapshot }) => ({
                    version,
                    operation,
                    createdAt,
                    actorId,
                    snapshot: snapshot ? ruleSchema.parse(snapshot) : null
                }))
            }
        }
        const types = await this.db.manager.find(OutboxType, { where, order: { editedAt: 'DESC', id: 'DESC' } })
        const usage: { typeId: string; lastUsed: Date }[] = types.length
            ? await this.db.query(
                  'SELECT "typeId",MAX("createdAt") AS "lastUsed" FROM agent_outbox_send WHERE "tenantId"=$1 AND "organizationId"=$2 AND "assistantId"=$3 AND "typeId" IS NOT NULL AND NOT test GROUP BY "typeId"',
                  [scope.tenantId, scope.organizationId, scope.assistantId]
              )
            : []
        const disabled = types.some((t) => !t.archived && !t.published && t.version > 1)
            ? await this.db.manager.find(OutboxRevision, {
                  where: { ...where, operation: 'disable' },
                  select: { typeId: true }
              })
            : []
        const editors = types.length
            ? await this.catalog.directory(
                  scope,
                  '',
                  types.map((t) => t.editorId)
              )
            : []
        const items = types.map(({ id, key, version, published, draft, live, archived, editorId, editedAt }) => ({
            id,
            key,
            version,
            published,
            rule: ruleSchema.parse(draft),
            active: live ? ruleSchema.parse(live) : null,
            editorId,
            editedAt,
            editor: editors.find((u) => u.kind === 'user' && u.id === editorId)?.name ?? editorId.slice(0, 8),
            lastUsed: usage.find((r) => r.typeId === id)?.lastUsed,
            state: archived
                ? 'archived'
                : published
                  ? 'active'
                  : disabled.some((r) => r.typeId === id)
                    ? 'disabled'
                    : 'draft'
        }))
        const detail = q.id ? items.find((t) => t.id === q.id) : undefined
        if (q.id && !detail) throw notificationError('unavailable')
        if (detail) {
            const refs = [
                ...detail.rule.triggers,
                ...detail.rule.recipients.map((r) => r.target),
                ...(detail.active?.recipients.map((r) => r.target) ?? [])
            ].flatMap((t) => ('id' in t ? [t.id] : []))
            return {
                item: {
                    ...detail,
                    pending: await pending(this.db.manager, where, detail, false),
                    choices: refs.length ? await this.catalog.directory(scope, '', refs) : []
                }
            }
        }
        return {
            items: items.filter(
                (t) =>
                    (!q.state || q.state === t.state) &&
                    (!q.search || [t.key, t.rule.name].join(' ').toLowerCase().includes(q.search.toLowerCase()))
            )
        }
    }

    async action(ctx: XpertResolvedViewHostContext, operation: OutboxAction, raw: unknown) {
        const { scope, admin } = await this.access(ctx)
        if (!admin) throw notificationError('denied')
        if (operation === 'retry') return this.history.retry(scope, raw)
        const parsed = outboxMutation.safeParse(raw)
        if (!parsed.success) throw notificationError('invalid')
        const { key, version, rule, previewProjectId } = parsed.data
        const projectReview = (operation === 'preview' || operation === 'publish') && rule?.scope === 'project'
        if (!!previewProjectId !== projectReview) throw notificationError('invalid')
        // A sample project is only a review input. Never persist it or use it for a tool call.
        const sample = previewProjectId
            ? (await this.catalog.projects(scope, scope.assistantId, previewProjectId)).find(
                  (p) => p.id === previewProjectId
              )
            : undefined
        if (previewProjectId && !sample) throw notificationError('denied')
        const where = assistantScope(scope, scope.assistantId)
        if (operation === 'test') {
            const type = await this.db.manager.findOneBy(OutboxType, { ...where, key, version, archived: false })
            if (!type?.published) throw notificationError('unavailable')
            const { name, description } = ruleSchema.parse(type.live)
            return this.routed.submit(
                scope,
                { id: type.id, key, name, description, version: type.published },
                null,
                null,
                randomUUID(),
                true
            )
        }
        if (operation === 'publish' || operation === 'preview') {
            if (!rule?.recipients.length || !rule.triggers.length) throw notificationError('invalid')
            const enabled = new Set([
                'in_app',
                ...(await this.preferences.channelOptions(scope)).filter((c) => c.available).map((c) => c.channel)
            ])
            if (rule.recipients.some((r) => r.channels?.some((c) => !enabled.has(c))))
                throw notificationError('invalid')
        }
        return this.db.transaction(async (tx) => {
            await ruleLock(tx, scope, key)
            const old = await tx.findOneBy(OutboxType, { ...where, key })
            if (old?.archived || (old?.version ?? 0) !== version) throw notificationError('conflict')
            if (!old && operation !== 'save' && operation !== 'preview') throw notificationError('invalid')
            const draft = rule ?? old?.draft
            if (!draft) throw notificationError('invalid')
            if (operation === 'publish' || operation === 'preview') {
                if (operation === 'publish' && old?.published === version) throw notificationError('conflict')
                const targets = await this.catalog.resolve(tx, { ...scope, projectId: sample?.id }, draft, true)
                if (!targets.length) throw notificationError('invalid')
                if (operation === 'preview')
                    return {
                        recipients: targets.length,
                        ...(sample
                            ? {
                                  projectName: sample.name,
                                  projectRecipients: targets.filter((target) =>
                                      target.rows.some((i) => isProjectTarget(draft.recipients[i].target))
                                  ).length,
                                  fixedRecipients: targets.filter((target) =>
                                      target.rows.some((i) => !isProjectTarget(draft.recipients[i].target))
                                  ).length
                              }
                            : {}),
                        overlap: targets.filter((target) => target.rows.length > 1).length,
                        pending: old ? await pending(tx, where, old, false) : 0,
                        notice: draft.notice,
                        previous: old?.live ? ruleSchema.parse(old.live) : null
                    }
                if (!isDeepStrictEqual(ruleSchema.parse(old.draft), draft)) throw notificationError('conflict')
            }
            if (operation !== 'save' && operation !== 'publish' && rule) throw notificationError('invalid')
            if (operation === 'save') {
                if (!rule) throw notificationError('invalid')
                await this.catalog.resolve(tx, scope, draft, true)
                if (!old) {
                    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [scope.assistantId])
                    if ((await tx.countBy(OutboxType, where)) >= 100) throw notificationError('limit')
                }
            }
            return this.edit(tx, scope, old, key, draft, operation)
        })
    }

    private async edit(
        tx: EntityManager,
        scope: TriggerScope,
        old: OutboxType | null,
        key: string,
        rule: OutboxRule,
        operation: OutboxAction
    ) {
        const where = assistantScope(scope, scope.assistantId)
        const version = (old?.version ?? 0) + 1
        const publish = operation === 'publish'
        const saving = operation === 'save'
        const cancelled = old?.published && !saving ? await pending(tx, where, old, true) : 0
        const type = await tx.save(OutboxType, {
            ...old,
            ...where,
            key,
            version,
            draft: saving ? rule : old.draft,
            archived: operation === 'archive',
            live: publish ? rule : saving ? (old?.live ?? null) : null,
            published: publish ? version : saving ? (old?.published ?? null) : null,
            editorId: scope.userId,
            editedAt: new Date()
        })
        await tx.insert(OutboxRevision, {
            ...where,
            typeId: type.id,
            version,
            actorId: scope.userId,
            operation,
            snapshot: type.draft
        })
        return { id: type.id, version, cancelled }
    }
}
