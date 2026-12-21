import { z } from 'zod/v3'
import { applicationDetailQuerySchema } from '../application/application-scope.schema'
import { applicationInitializeSchema } from '../application-toolsets/application-initialize.schema'
import { sharingSearchSchema } from '../../xpert/sharing/sharing.schema'

export const roleSharingQuery = applicationDetailQuerySchema.extend({ installationScope: z.literal('organization') })
export const recipientSearchQuery = roleSharingQuery.extend(sharingSearchSchema.shape)
export type RoleSharingQuery = z.output<typeof roleSharingQuery>
export type RecipientSearch = z.output<typeof recipientSearchQuery>

const ids = z
    .array(z.string().uuid())
    .max(100)
    .refine((items) => new Set(items).size === items.length)
const recipients = z.object({ userIds: ids, groupIds: ids, revision: z.string().uuid().nullable() }).strict()
const sharingInput = z
    .record(
        z
            .string()
            .max(255)
            .regex(/^assistant:(primary|(role|standalone):.+)$/),
        recipients.transform(({ userIds, groupIds, revision }) => ({ userIds, groupIds, revision }))
    )
    .refine((rows) => Object.keys(rows).length > 0 && Object.keys(rows).length <= 100)
export type SharingInput = z.output<typeof sharingInput>

/** Hosted setup is the only caller that can combine sharing with an organization installation. */
export const initializeWithSharing = z
    .object({ initialization: applicationInitializeSchema, sharing: sharingInput })
    .strict()
    .refine(
        ({ initialization, sharing }) =>
            initialization.installationScope === 'organization' &&
            Object.keys(sharing).every((key) => {
                const appointment = initialization.roleAssignments?.[key]
                return (
                    !!appointment &&
                    (!!appointment.roleKey || (!sharing[key].userIds.length && !sharing[key].groupIds.length))
                )
            })
    )
export type SetupWithSharing = z.output<typeof initializeWithSharing>
