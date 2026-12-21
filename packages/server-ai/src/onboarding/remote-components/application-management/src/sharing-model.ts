import type { PluginApplicationDetail } from '@xpert-ai/contracts'
import { z } from 'zod/v3'
export const user = z
    .object({
        id: z.string(),
        firstName: z.string().nullish(),
        lastName: z.string().nullish(),
        username: z.string().nullish(),
        email: z.string().nullish()
    })
    .transform(({ id, firstName, lastName, username, email }) => ({
        id,
        label: [[firstName, lastName].filter(Boolean).join(' ') || username, email].filter(Boolean).join(' · ') || id
    }))
export const group = z.object({ id: z.string(), name: z.string() }).transform(({ id, name }) => ({ id, label: name }))
export const grants = z.object({
    canManage: z.boolean(),
    canUseGroups: z.boolean(),
    rows: z.record(z.object({ users: z.array(user), groups: z.array(group), revision: z.string().nullable() }))
})
export type Recipient = z.output<typeof user>
export type Selection = { users: Recipient[]; groups: Recipient[] }
export type Sharing = z.output<typeof grants>
export type Selections = Record<string, Selection>
type Roles = NonNullable<PluginApplicationDetail['roleAssignments']>
export function sharingChanges(sharing: Sharing | undefined, selected: Selections, roles: Roles, original: Roles = {}) {
    const changes: Record<string, { userIds: string[]; groupIds: string[]; revision: string | null }> = {}
    if (!sharing?.canManage) return changes
    const ids = (items: Recipient[] = []) => items.map((item) => item.id).sort()
    for (const [key, role] of Object.entries(roles)) {
        if (!role.roleKey) continue
        const before = sharing.rows[key]
        const userIds = ids(selected[key]?.users)
        const groupIds = sharing.canUseGroups ? ids(selected[key]?.groups) : []
        const replacing = original[key]?.appointmentId && original[key]?.roleKey !== role.roleKey
        if (
            replacing
                ? userIds.length || groupIds.length
                : userIds.join() !== ids(before?.users).join() ||
                  (sharing.canUseGroups && groupIds.join() !== ids(before?.groups).join())
        )
            changes[key] = { userIds, groupIds, revision: before?.revision ?? null }
    }
    return changes
}
