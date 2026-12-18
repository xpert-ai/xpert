import type { ResourceCardActionOutcome } from '@xpert-ai/contracts'
import { TenantOrganizationBaseEntity } from '@xpert-ai/server-core'
import { Check, Column, Entity, Unique } from 'typeorm'

// A missing outcome is an unresolved claim. Never infer from its age that a write can be retried.
// Scope + key and single-use grant constraints are enforced across workers by the database.
@Entity('resource_card_action_receipt')
@Check('CHK_card_action_scope', '"tenantId" IS NOT NULL AND "organizationId" IS NOT NULL')
@Unique('UQ_card_action_key', ['tenantId', 'organizationId', 'userId', 'keyDigest'])
@Unique('UQ_card_action_claim', ['claimedTicket'])
@Unique('UQ_card_action_offer', ['issuedTicket'])
export class ResourceCardActionReceipt extends TenantOrganizationBaseEntity {
    declare id: string
    declare tenantId: string
    declare organizationId: string
    @Column({ type: 'uuid' }) userId: string
    @Column({ type: 'varchar', length: 512 }) actionId: string
    @Column({ type: 'varchar', length: 64 }) keyDigest: string
    @Column({ type: 'varchar', length: 64 }) resourceDigest: string
    @Column({ type: 'bigint', nullable: true }) expectedRevision: string | null
    @Column({ type: 'bigint', nullable: true }) revision: string | null
    @Column({ type: 'varchar', length: 64 }) traceDigest: string
    @Column({ type: 'varchar', length: 64 }) inputDigest: string
    @Column({ type: 'varchar', length: 64 }) sourceDigest: string
    @Column({ type: 'varchar', length: 64, nullable: true }) issuedTicket: string | null
    @Column({ type: 'varchar', length: 64, nullable: true }) claimedTicket: string | null
    @Column({ type: 'varchar', nullable: true }) outcome: ResourceCardActionOutcome | null
    @Column({ type: 'text', nullable: true }) encryptedResult: string | null
}
