import type { OrganizationApplicationOnboardingProgress, PersonalEntryOnboardingProgress } from '@xpert-ai/contracts'
import { TenantOrganizationBaseEntity } from '@xpert-ai/server-core'
import { Column, Entity, Index } from 'typeorm'
import {
    organizationOnboardingProgressSchema,
    personalOnboardingProgressSchema
} from './organization-onboarding.schema'

@Entity('organization_onboarding')
@Index(['tenantId', 'organizationId'], { unique: true })
export class OrganizationOnboarding extends TenantOrganizationBaseEntity {
    @Column({
        type: 'jsonb',
        transformer: {
            to: (value: OrganizationApplicationOnboardingProgress) => value,
            from: (value: unknown) => organizationOnboardingProgressSchema.parse(value)
        }
    })
    progress: OrganizationApplicationOnboardingProgress
}

@Entity('user_organization_onboarding')
@Index(['tenantId', 'organizationId', 'userId'], { unique: true })
export class UserOrganizationOnboarding extends TenantOrganizationBaseEntity {
    @Column({ type: 'uuid' })
    userId: string

    @Column({
        type: 'jsonb',
        transformer: {
            to: (value: PersonalEntryOnboardingProgress) => value,
            from: (value: unknown) => personalOnboardingProgressSchema.parse(value)
        }
    })
    progress: PersonalEntryOnboardingProgress
}
