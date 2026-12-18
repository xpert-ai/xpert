import { Injectable } from '@nestjs/common'
import { QueryBus } from '@nestjs/cqrs'
import { UserType } from '@xpert-ai/contracts'
import { DataSource, EntityManager, IsNull, Not } from 'typeorm'
import { z } from 'zod/v3'
import { ListAssistantProjectsQuery } from '../../xpert-project/queries/index'
import type { Recipient } from '../notification-delivery.utils'
import { notificationError } from '../notification.errors'
import { OutboxType } from './outbox.entities'
import {
    directoryEntry,
    outboxKind,
    projectRole,
    ruleSchema,
    uuid,
    type Destination,
    type OutboxRule
} from './rules.schema'

export type Organization = Pick<Recipient, 'organizationId' | 'tenantId'>
export type AssistantScope = Organization & { assistantId: string }
export const organization = ({ tenantId, organizationId }: Organization) => ({ tenantId, organizationId })
export const assistantScope = (scope: Organization, assistantId: string): AssistantScope => ({
    ...organization(scope),
    assistantId
})
const memberSchema = z.object({
    id: uuid,
    groups: z.array(uuid),
    roleId: uuid.nullable(),
    projectRole: projectRole.nullable()
})
export type Member = Required<z.output<typeof memberSchema>>
export type Target = { userId: string; rows: number[]; channels: string[] | null }
const memberFrom = `FROM "user" u
    JOIN user_organization m ON m."userId"=u.id AND m."tenantId"=u."tenantId" AND m."isActive"
    JOIN organization o ON o.id=m."organizationId" AND o."tenantId"=m."tenantId" AND o."isActive"`
const eligible = `u."tenantId"=$1 AND m."organizationId"=$2 AND u."isActive" AND u."deletedAt" IS NULL AND u.type=$3`
// Both single-user rechecks and initial fan-out use the same scoped membership. Owners need no membership row.
const withRoles = `${memberFrom}
    LEFT JOIN role r ON r.id=u."roleId" AND r."tenantId"=u."tenantId"
    LEFT JOIN xpert_project p ON p.id=$5 AND p."tenantId"=$1 AND p."organizationId"=$2 AND p.status IS DISTINCT FROM 'archived'
    LEFT JOIN xpert_project_membership pm ON pm."projectId"=p.id AND pm."tenantId"=$1 AND pm."organizationId"=$2
        AND pm."userId"=u.id AND pm."removedAt" IS NULL AND pm."deletedAt" IS NULL`
const effectiveRole = `CASE WHEN p."ownerId"=u.id THEN 'owner' ELSE pm.role END`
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
        case 'role':
            return member.roleId === selector.id
        case 'project_members':
            return !!member.projectRole
        case 'project_role':
            return member.projectRole === selector.role
    }
}
export function canTrigger(rule: OutboxRule, member: Member | undefined, projectId?: string | null) {
    if (!member || (projectId ? rule.scope === 'organization' || !member.projectRole : rule.scope === 'project'))
        return false
    return rule.triggers.some((s) => matches(s, member, member.id))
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
    constructor(
        readonly db: DataSource,
        private readonly queries: QueryBus
    ) {}

    projects(scope: Recipient, assistantId: string, projectId?: string) {
        return this.queries.execute(
            new ListAssistantProjectsQuery({ ...organization(scope), userId: scope.userId }, assistantId, projectId)
        )
    }

    async directory(scope: Organization, search = '', ids: string[] = [], tx = this.db.manager) {
        const rows: unknown = await tx.query(
            `SELECT * FROM (
        SELECT DISTINCT 'user' AS kind,u.id,${display} AS name ${memberFrom} WHERE ${eligible}
        UNION ALL SELECT 'group',g.id,g.name FROM user_group g WHERE ${groups}
        UNION ALL SELECT 'role',r.id,r.name FROM role r WHERE r."tenantId"=$1
        ) choices WHERE CASE WHEN cardinality($4::uuid[])>0 THEN id=ANY($4) ELSE strpos(lower(name),lower($5))>0 END
        ORDER BY name,id LIMIT CASE WHEN cardinality($4::uuid[])>0 THEN 200 ELSE 120 END`,
            [scope.tenantId, scope.organizationId, UserType.USER, ids, search]
        )
        return z.array(directoryEntry).parse(rows)
    }

    async member(scope: Recipient, tx = this.db.manager, projectId?: string | null): Promise<Member | undefined> {
        const rows: unknown = await tx.query(
            `SELECT u.id,r.id AS "roleId",${effectiveRole} AS "projectRole",ARRAY(SELECT g.id FROM user_group g
            JOIN user_group_to_user gu ON gu."userGroupId"=g.id WHERE gu."userId"=u.id AND ${groups}) AS groups
            ${withRoles} WHERE ${eligible} AND u.id=$4 LIMIT 1`,
            [scope.tenantId, scope.organizationId, UserType.USER, scope.userId, projectId ?? null]
        )
        return memberSchema.array().parse(rows)[0] as Member | undefined
    }

    async resolve(
        tx: EntityManager,
        scope: Recipient & { projectId?: string | null },
        rule: OutboxRule,
        validate = false
    ) {
        const selectors = rule.recipients.map((r) => r.target)
        const ids = (kind: 'user' | 'group' | 'role') => selectors.flatMap((s) => (s.kind === kind ? [s.id] : []))
        if (validate) {
            const refs = [...selectors, ...rule.triggers].flatMap((s) => ('id' in s ? [s] : []))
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
        const roles = selectors.some((s) => s.kind === 'project_members')
            ? projectRole.options
            : selectors.flatMap((s) => (s.kind === 'project_role' ? [s.role] : []))
        const rows: unknown = await tx.query(
            `SELECT u.id,r.id AS "roleId",${effectiveRole} AS "projectRole",array_remove(array_agg(DISTINCT g.id),NULL) AS groups
           ${withRoles}
           LEFT JOIN user_group_to_user gu ON gu."userId"=u.id AND gu."userGroupId"=ANY($6::uuid[])
           LEFT JOIN user_group g ON g.id=gu."userGroupId" AND ${groups}
           WHERE ${eligible} AND (u.id=ANY($4::uuid[]) OR g.id IS NOT NULL OR r.id=ANY($7::uuid[]) OR (${effectiveRole})=ANY($8::varchar[]))
           GROUP BY u.id,r.id,p."ownerId",pm.role ORDER BY u.id LIMIT 101`,
            [
                scope.tenantId,
                scope.organizationId,
                UserType.USER,
                explicit,
                scope.projectId ?? null,
                ids('group'),
                ids('role'),
                roles
            ]
        )
        const targets = memberSchema
            .array()
            .parse(rows)
            .flatMap((m) => targetFor(rule, m as Member, scope.userId) ?? [])
        if (targets.length > rule.maxRecipients) throw notificationError('invalid')
        // A project-scoped draft can be saved before the administrator selects a
        // review project. Publish and runtime dispatch always provide a concrete
        // project and therefore still require at least one resolved recipient.
        if (!targets.length && !(rule.scope === 'project' && !scope.projectId)) throw notificationError('invalid')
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
        // Preferences are per type, so offer the union of channels available in the user's bound projects.
        const memberships = new Map<string, Awaited<ReturnType<OutboxCatalog['projects']>>>()
        const kinds: Array<{ key: string; label: { en_US: string; zh_Hans: string }; channels?: string[] }> = []
        for (const type of rows) {
            const rule = ruleSchema.parse(type.live)
            const targets: Target[] = []
            const fixed = targetFor(rule, member, canTrigger(rule, member) ? scope.userId : '')
            if (fixed) targets.push(fixed)
            if (rule.scope === 'project') {
                if (!memberships.has(type.assistantId))
                    memberships.set(type.assistantId, await this.projects(scope, type.assistantId))
                for (const project of memberships.get(type.assistantId)) {
                    const actor = { ...member, projectRole: project.role }
                    const match = targetFor(rule, actor, canTrigger(rule, actor, project.id) ? scope.userId : '')
                    if (match) targets.push(match)
                }
            }
            if (!targets.length) continue
            const channels = targets.some((t) => t.channels === null)
                ? null
                : [...new Set(targets.flatMap((t) => t.channels))]
            kinds.push({
                key: outboxKind(type.id),
                label: { en_US: rule.name, zh_Hans: rule.name },
                ...(channels ? { channels } : {})
            })
        }
        return kinds
    }
}
