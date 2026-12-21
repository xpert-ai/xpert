import { z } from 'zod/v3'

const ids = z.array(z.string().uuid())
/** Private installation receipts distinguish setup-owned links from pre-existing Assistant shares. */
export const roleSharingReceipts = z.record(
    z.string().uuid(),
    z
        .object({
            revision: z.string().uuid(),
            roleKey: z.string().min(1),
            userIds: ids,
            groupIds: ids,
            addedUserIds: ids,
            addedGroupIds: ids
        })
        .strict()
        .transform(({ revision, roleKey, userIds, groupIds, addedUserIds, addedGroupIds }) => ({
            revision,
            roleKey,
            userIds,
            groupIds,
            addedUserIds,
            addedGroupIds
        }))
)
export type RoleSharingReceipts = z.output<typeof roleSharingReceipts>
