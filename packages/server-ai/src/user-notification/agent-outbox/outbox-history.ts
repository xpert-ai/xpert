import { Injectable } from '@nestjs/common'
import { DataSource, EntityManager } from 'typeorm'
import { z } from 'zod/v3'
import { randomUUID } from 'node:crypto'
import { AgentOutputDelivery, AgentOutputMember, AgentOutputMessage } from '../notification.entities'
import { notificationError } from '../notification.errors'
import { enqueueNotification } from '../notification.outbox'
import { lockRecipient } from '../output/output-store'
import { OutboxRevision, OutboxSend, OutboxType } from './outbox.entities'
import { assistantScope, organization } from './outbox-catalog'
import { ruleLock, type TriggerScope } from './routed-outbox'
import { outboxKind, outboxRouteSchema, uuid, type OutboxQuery } from './rules.schema'

const link = `m."tenantId"=s."tenantId" AND m."organizationId"=s."organizationId"
  AND m.plugin='platform.agent-outbox' AND (
    (s."typeId" IS NOT NULL AND m.route IS NOT NULL AND m.route->>'sendId'=s.id::text)
    OR (s."typeId" IS NULL AND m.kind='assistant.notification' AND m."outputKey"=s."callKey" AND m."userId"=s."actorId"))`
const memberJoins = `LEFT JOIN agent_output_member b ON b."messageId"=m.id AND b."tenantId"=s."tenantId"
 LEFT JOIN agent_output_delivery d ON d.id=b."deliveryId" AND d."tenantId"=s."tenantId"
 AND d."organizationId"=s."organizationId" AND d."userId"=m."userId" AND d.kind=m.kind
 LEFT JOIN notification_outbox q ON q."tenantId"=s."tenantId" AND q."eventKey"='output:'||d.id::text`
const outcome = `CASE WHEN b.included=false THEN 'cancelled' WHEN d.state='pending' AND q.state='blocked' THEN 'blocked' ELSE d.state END`
const summary = z.object({
    id: uuid,
    typeId: uuid.nullable(),
    name: z.string(),
    test: z.boolean(),
    version: z.number(),
    createdAt: z.date(),
    recipients: z.number(),
    success: z.number(),
    total: z.number(),
    status: z.string(),
    cursor: z.string()
})
const attempt = z.object({
    id: uuid.nullable(),
    channel: z.string().nullable(),
    state: z.string().nullable(),
    attemptedAt: z.date().nullable(),
    reason: z.string().nullable(),
    userId: uuid,
    availableAt: z.date().nullable(),
    attemptId: uuid.nullable(),
    readAt: z.date().nullable()
})
export const retryRequest = z.object({ sendId: uuid, deliveryId: uuid, attemptId: uuid }).strict()

@Injectable()
export class OutboxHistory {
    constructor(private readonly db: DataSource) {}
    async list(scope: TriggerScope, admin: boolean, input: OutboxQuery) {
        const cursor = input.cursor?.split('|')
        if (
            cursor &&
            (cursor.length !== 2 ||
                !uuid.safeParse(cursor[1]).success ||
                !/^\d{4}-\d\d-\d\d .+/.test(cursor[0]) ||
                !Number.isFinite(Date.parse(cursor[0])))
        )
            throw notificationError('invalid')
        // Each member counts once even when several sends share a quiet-hours digest.
        const rows: unknown = await this.db.query(
            `WITH counts AS (
          SELECT s.id,s."typeId",s.name,s.version,s.test,s."createdAt",s.recipients,
          s."createdAt"::text||'|'||s.id::text AS cursor,
          count(d.id)::int AS total,count(*) FILTER(WHERE ${outcome} IN ('delivered','accepted'))::int AS success,
          bool_or(${outcome}='unknown') AS uncertain,bool_or(${outcome}='pending') AS waiting,
          bool_or(${outcome} IN ('failed','blocked')) AS failed
          FROM agent_outbox_send s LEFT JOIN agent_output_message m ON ${link} ${memberJoins}
          WHERE s."tenantId"=$1 AND s."organizationId"=$2 AND s."assistantId"=$3
          AND ($4::uuid IS NULL OR s."actorId"=$4) AND ($5::uuid IS NULL OR s."typeId"=$5)
          AND ($6::timestamptz IS NULL OR (s."createdAt",s.id)<($6,$7::uuid))
          AND ($8::timestamptz IS NULL OR s."createdAt">=$8) AND ($9::timestamptz IS NULL OR s."createdAt"<$9)
          AND strpos(lower(s.name),lower($10))>0 AND s."createdAt">now()-interval '90 days'
          GROUP BY s.id
        ), results AS (SELECT *, CASE WHEN uncertain THEN 'unknown' WHEN waiting THEN 'pending'
          WHEN success=total AND total>0 THEN 'success' WHEN success>0 THEN 'partial' WHEN failed THEN 'failed'
          ELSE 'cancelled' END AS status FROM counts)
          SELECT * FROM results WHERE ($11::text IS NULL OR status=$11)
          ORDER BY "createdAt" DESC,id DESC LIMIT 21`,
            [
                scope.tenantId,
                scope.organizationId,
                scope.assistantId,
                admin ? null : scope.userId,
                input.typeId ?? null,
                cursor?.[0] ?? null,
                cursor?.[1] ?? null,
                input.since ?? null,
                input.until ?? null,
                input.search ?? '',
                input.status ?? null
            ]
        )
        const data = z.array(summary).parse(rows)
        return { items: data.slice(0, 20), nextCursor: data.length > 20 ? data[19].cursor : undefined }
    }

    async details(scope: TriggerScope, admin: boolean, id: string) {
        if (!id) throw notificationError('invalid')
        const send = await this.db.manager.findOneBy(OutboxSend, {
            id,
            ...assistantScope(scope, scope.assistantId),
            ...(!admin ? { actorId: scope.userId } : {})
        })
        if (!send || Date.now() - send.createdAt.getTime() > 90 * 86400000) throw notificationError('unavailable')
        const rows: unknown = await this.db.query(
            `SELECT d.id,d.channel,${outcome} AS state,d."attemptedAt",d.reason,m."userId",q."availableAt",d."attemptId",n."readAt"
            FROM agent_outbox_send s JOIN agent_output_message m ON ${link} ${memberJoins}
            LEFT JOIN user_notification n ON n."tenantId"=s."tenantId" AND n."userId"=m."userId" AND n."eventKey"='output:'||d.id::text
            WHERE s.id=$1 ORDER BY m."userId",d.channel`,
            [id]
        )
        const attempts = z.array(attempt).parse(rows)
        const type = send.typeId
            ? await this.db.manager.findOneBy(OutboxType, {
                  id: send.typeId,
                  ...assistantScope(scope, scope.assistantId)
              })
            : null
        return {
            item: {
                id,
                version: send.version,
                name: send.name,
                createdAt: send.createdAt,
                test: send.test,
                actorId: admin ? send.actorId : undefined,
                executionId: admin || scope.userId === send.actorId ? send.executionId : undefined,
                attempts: attempts.map((a) =>
                    admin
                        ? {
                              ...a,
                              retry:
                                  !!type &&
                                  type.published === send.version &&
                                  a.state === 'failed' &&
                                  !!a.attemptId &&
                                  !send.test
                          }
                        : { state: a.state, attemptedAt: a.attemptedAt }
                )
            }
        }
    }

    // A retry gets a fresh one-member delivery. A failed batch may contain other senders' results.
    async retry(scope: TriggerScope, raw: unknown) {
        const parsed = retryRequest.safeParse(raw)
        if (!parsed.success) throw notificationError('invalid')
        const { sendId, deliveryId, attemptId } = parsed.data
        return this.db.transaction(async (tx) => {
            const where = assistantScope(scope, scope.assistantId)
            const send = await tx.findOneBy(OutboxSend, { ...where, id: sendId, test: false })
            if (!send?.typeId || !send.source || Date.now() - send.createdAt.getTime() > 90 * 86400000)
                throw notificationError('denied')
            const type = await tx.findOneBy(OutboxType, { ...where, id: send.typeId })
            if (!type) throw notificationError('denied')
            await ruleLock(tx, scope, type.key)
            if (!(await tx.existsBy(OutboxType, { ...where, id: type.id, published: send.version, archived: false })))
                throw notificationError('unavailable')
            const previous = await tx.findOneBy(AgentOutputDelivery, {
                ...organization(scope),
                id: deliveryId,
                attemptId,
                kind: outboxKind(type.id),
                state: 'failed'
            })
            if (!previous || previous.channel === 'in_app') throw notificationError('denied')
            const recipient = { ...organization(scope), userId: previous.userId }
            await lockRecipient(tx, recipient)
            const message = await tx.findOneBy(AgentOutputMessage, {
                ...recipient,
                outputKey: sendId,
                kind: previous.kind,
                plugin: 'platform.agent-outbox'
            })
            if (!message || outboxRouteSchema.safeParse(message.route).data?.sendId !== sendId)
                throw notificationError('denied')
            const member = await tx.findOne(AgentOutputMember, {
                where: { messageId: message.id, deliveryId, included: true, channel: previous.channel },
                lock: { mode: 'pessimistic_write' }
            })
            if (!member) throw notificationError('conflict')
            const next = await tx.save(AgentOutputDelivery, {
                ...recipient,
                kind: previous.kind,
                channel: previous.channel,
                groupKey: randomUUID(),
                state: 'pending',
                preferenceRevision: previous.preferenceRevision
            })
            await tx.update(AgentOutputMember, member.id, { deliveryId: next.id })
            await tx.insert(OutboxRevision, {
                ...where,
                typeId: type.id,
                version: send.version,
                actorId: scope.userId,
                operation: 'retry',
                deliveryId,
                attemptId
            })
            await enqueueNotification(tx, scope.tenantId, previous.userId, 'output:' + next.id, {
                type: 'agent.output.dispatch',
                deliveryId: next.id
            })
            return { id: send.id }
        })
    }
}

// Retain the call key so a delayed replay cannot re-expand a historic audience.
export async function expireOutbox(tx: EntityManager) {
    await tx.query(`WITH expired AS (
       SELECT s.id FROM agent_outbox_send s WHERE s."createdAt"<now()-interval '90 days' AND s.recipients>0
       AND NOT EXISTS (SELECT 1 FROM agent_output_message m ${memberJoins} WHERE ${link} AND d.state IN ('pending','unknown'))
       ORDER BY s."createdAt" LIMIT 500 FOR UPDATE SKIP LOCKED
    ), scrubbed AS (UPDATE agent_outbox_send s SET source=NULL,recipients=0,"executionId"=NULL FROM expired e WHERE s.id=e.id RETURNING s.*)
    DELETE FROM agent_output_message m USING scrubbed s WHERE ${link}`)
}
