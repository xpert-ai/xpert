import { Injectable } from '@nestjs/common'
import { UserType } from '@xpert-ai/contracts'
import { DataSource, EntityManager, IsNull, Not } from 'typeorm'
import { z } from 'zod/v3'
import type { Recipient } from '../notification-delivery.utils'
import { notificationError } from '../notification.errors'
import { OutboxType } from './outbox.entities'
import { directoryEntry, outboxKind, ruleSchema, uuid, type Destination, type OutboxRule } from './rules.schema'

export type Organization = Pick<Recipient, 'organizationId' | 'tenantId'>
export type AssistantScope = Organization & { assistantId: string }
export const organization = ({ tenantId, organizationId }: Organization) => ({ tenantId, organizationId })
export const assistantScope = (scope: Organization, assistantId: string): AssistantScope => ({
    ...organization(scope),
    assistantId
})
export type Member = { id: string; groups: string[] }
export type Target = { userId: string; rows: number[]; channels: string[] | null }
const members = z.array(z.object({ id: uuid, groups: z.array(uuid) }))
const memberFrom = `FROM "user" u
    JOIN user_organization m ON m."userId"=u.id AND m."tenantId"=u."tenantId" AND m."isActive"
    JOIN organization o ON o.id=m."organizationId" AND o."tenantId"=m."tenantId" AND o."isActive"`
const eligible = `u."tenantId"=$1 AND m."organizationId"=$2 AND u."isActive" AND u.type=$3`
const groups = `g."tenantId"=$1 AND g."organizationId"=$2 AND g."managedBy" IS NULL`
const display = `coalesce(nullif(trim(concat_ws(' ',u."firstName",u."lastName")),''),nullif(u.username,''),left(u.id::text,8))`
function matches(selector: Destination, member: Member, actorId: string) {
    switch (selector.kind) {
        case 'self':
            return actorId === member.id
        case 'user':
            return selector.id === member.id
        case 'group':
            return member.groups.includes(selector.id)
    }
}
export function canTrigger(rule: OutboxRule, member: Member | undefined) {
    return !!member && rule.triggers.some((s) => matches(s, member, member.id))
}

// Match only rows effective at acceptance. Joining another group must never unlock a queued channel.
export function targetFor(rule: OutboxRule, member: Member, actorId: string, frozen?: number[]): Target | null {
    const rows: number[] = []
    const channels = new Set<string>()
    let personal = false
    rule.recipients.forEach((entry, i) => {
        if ((!frozen || frozen.includes(i)) && matches(entry.target, member, actorId)) {
            rows.push(i)
            if (entry.channels === null) personal = true
            else entry.channels.forEach((c) => channels.add(c))
        }
    })
    return rows.length ? { userId: member.id, rows, channels: personal ? null : [...channels] } : null
}

@Injectable()
export class OutboxCatalog {
    constructor(readonly db: DataSource) {}

    async directory(scope: Organization, search = '', ids: string[] = [], tx = this.db.manager) {
        const rows: unknown = await tx.query(
            `SELECT * FROM (
        SELECT DISTINCT 'user' AS kind,u.id,${display} AS name ${memberFrom} WHERE ${eligible}
        UNION ALL SELECT 'group',g.id,g.name FROM user_group g WHERE ${groups}
        ) choices WHERE CASE WHEN cardinality($4::uuid[])>0 THEN id=ANY($4) ELSE strpos(lower(name),lower($5))>0 END
        ORDER BY name,id LIMIT CASE WHEN cardinality($4::uuid[])>0 THEN 150 ELSE 120 END`,
            [scope.tenantId, scope.organizationId, UserType.USER, ids, search]
        )
        return z.array(directoryEntry).parse(rows)
    }

    async member(scope: Recipient, tx = this.db.manager): Promise<Member | undefined> {
        const rows: unknown = await tx.query(
            `SELECT u.id,ARRAY(SELECT g.id FROM user_group g
            JOIN user_group_to_user gu ON gu."userGroupId"=g.id WHERE gu."userId"=u.id AND ${groups}) AS groups
            ${memberFrom} WHERE ${eligible} AND u.id=$4 LIMIT 1`,
            [scope.tenantId, scope.organizationId, UserType.USER, scope.userId]
        )
        return members.parse(rows)[0] as Member | undefined
    }

    async resolve(tx: EntityManager, scope: Recipient, rule: OutboxRule, validate = false) {
        const selectors = rule.recipients.map((r) => r.target)
        const ids = (kind: 'user' | 'group') => selectors.flatMap((s) => (s.kind === kind ? [s.id] : []))
        if (validate) {
            const refs = [...selectors, ...rule.triggers].filter((s) => s.kind !== 'self')
            const found = refs.length
                ? await this.directory(
                      scope,
                      '',
                      refs.map((s) => s.id),
                      tx
                  )
                : []
            if (refs.some((s) => !found.some((r) => r.id === s.id && r.kind === s.kind)))
                throw notificationError('invalid')
        }
        const explicit = ids('user')
        if (selectors.some((s) => s.kind === 'self')) explicit.push(scope.userId)
        const rows: unknown = await tx.query(
            `SELECT u.id, array_remove(array_agg(DISTINCT g.id),NULL) AS groups
           ${memberFrom}
           LEFT JOIN user_group_to_user gu ON gu."userId"=u.id AND gu."userGroupId"=ANY($5::uuid[])
           LEFT JOIN user_group g ON g.id=gu."userGroupId" AND ${groups}
           WHERE ${eligible} AND (u.id=ANY($4::uuid[]) OR g.id IS NOT NULL)
           GROUP BY u.id ORDER BY u.id LIMIT 101`,
            [scope.tenantId, scope.organizationId, UserType.USER, explicit, ids('group')]
        )
        const targets = members.parse(rows).flatMap((m) => targetFor(rule, m as Member, scope.userId) ?? [])
        if (targets.length > rule.maxRecipients) throw notificationError('invalid')
        return targets
    }

    async active(scope: Organization, assistantId?: string) {
        return this.db.manager.find(OutboxType, {
            where: {
                ...organization(scope),
                ...(assistantId ? { assistantId } : {}),
                published: Not(IsNull()),
                archived: false
            },
            order: { key: 'ASC' }
        })
    }

    async kinds(scope: Recipient) {
        const rows = await this.active(scope)
        if (!rows.length) return []
        const member = await this.member(scope)
        if (!member) return []
        return rows.flatMap((type) => {
            const rule = ruleSchema.parse(type.live)
            const target = targetFor(rule, member, canTrigger(rule, member) ? scope.userId : '')
            if (!target) return []
            return [
                {
                    key: outboxKind(type.id),
                    label: { en_US: rule.name, zh_Hans: rule.name },
                    ...(target.channels ? { channels: target.channels } : {})
                }
            ]
        })
    }
}
