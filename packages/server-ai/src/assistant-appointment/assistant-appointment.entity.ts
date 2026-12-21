import { BaseEntity } from '@xpert-ai/server-core'
import { Check, Column, Entity, Index } from 'typeorm'

/** One term of service. Historical references survive removal of either the installation or assistant. */
@Entity('assistant_appointment')
@Check('CHK_assistant_appointment_term', '"endsAt" IS NULL OR "endsAt" >= "startsAt"')
@Index('UQ_assistant_appointment_current', ['tenantId', 'organizationId', 'installationId', 'xpertId'], {
    unique: true,
    where: '"endsAt" IS NULL'
})
@Index('IDX_assistant_appointment_candidates', ['tenantId', 'organizationId', 'installationId', 'roleKey'], {
    where: '"endsAt" IS NULL'
})
export class AssistantAppointment extends BaseEntity {
    @Column({ type: 'uuid' }) tenantId: string
    @Column({ type: 'uuid' }) organizationId: string
    @Column({ type: 'uuid' }) installationId: string
    @Column({ type: 'uuid' }) xpertId: string
    @Column({ type: 'varchar', length: 160 }) roleKey: string
    @Column({ type: 'timestamptz' }) startsAt: Date
    @Column({ type: 'timestamptz', nullable: true }) endsAt: Date | null
}
