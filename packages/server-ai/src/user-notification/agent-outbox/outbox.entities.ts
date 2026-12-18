import { Column, Entity, Index } from 'typeorm'
import { NotificationTenantEntity } from '../notification-tenant.entity'
import type { AssistantOutput } from './agent-outbox.schema'
import type { OutboxRule } from './rules.schema'

abstract class ScopedOutboxRow extends NotificationTenantEntity {
    @Column('uuid') organizationId: string
    @Column('uuid') assistantId: string
}

@Entity('agent_outbox_type')
@Index('uq_outbox_type_key', ['tenantId', 'organizationId', 'assistantId', 'key'], { unique: true })
export class OutboxType extends ScopedOutboxRow {
    @Column('varchar') key: string
    @Column('int') version: number
    @Column('int', { nullable: true }) published: number | null
    @Column('jsonb') draft: OutboxRule
    @Column('jsonb', { nullable: true }) live: OutboxRule | null
    @Column('boolean', { default: false }) archived: boolean
    @Column('uuid') editorId: string
    @Column('timestamptz') editedAt: Date
}

@Entity('agent_outbox_revision')
@Index('ix_outbox_revision', ['typeId', 'version'])
export class OutboxRevision extends ScopedOutboxRow {
    @Column('uuid') typeId: string
    @Column('int') version: number
    @Column('uuid') actorId: string
    @Column('varchar') operation: string
    @Column('jsonb', { nullable: true }) snapshot: OutboxRule | null
    @Column('uuid', { nullable: true }) deliveryId: string | null
    @Column('uuid', { nullable: true }) attemptId: string | null
}

@Entity('agent_outbox_send')
@Index('uq_outbox_call', ['tenantId', 'organizationId', 'assistantId', 'actorId', 'callKey'], { unique: true })
@Index('ix_outbox_send_history', ['tenantId', 'organizationId', 'assistantId', 'createdAt', 'id'])
@Index('ix_outbox_send_quota', ['typeId', 'createdAt'])
export class OutboxSend extends ScopedOutboxRow {
    @Column('uuid', { nullable: true }) typeId: string | null
    @Column('int') version: number
    @Column('uuid') actorId: string
    @Column('varchar') callKey: string
    @Column('varchar') fingerprint: string
    @Column('varchar') name: string
    @Column('varchar', { nullable: true }) executionId: string | null
    @Column('boolean', { default: false }) test: boolean
    @Column('jsonb', { nullable: true }) source: AssistantOutput | null
    @Column('int') recipients: number
}
