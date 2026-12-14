import { TenantOrganizationBaseEntity } from '@xpert-ai/server-core'
import { Column, Entity, Index } from 'typeorm'
import type { AgentPluginPublicationRecord, AgentPluginPublicationReceipt } from '@xpert-ai/contracts'

@Entity('agent_plugin_publication')
@Index(['tenantId', 'scopeKey', 'requestId'], { unique: true })
export class AgentPluginPublication extends TenantOrganizationBaseEntity implements AgentPluginPublicationRecord {
    @Column({ type: 'varchar' }) scopeKey: string
    @Column({ type: 'uuid' }) requestId: string
    @Column({ type: 'varchar' }) requestDigest: string
    @Column({ type: 'varchar' }) digest: string
    @Column({ type: 'uuid' }) userId: string
    @Column({ type: 'uuid' }) projectId: string
    @Column({ type: 'uuid' }) xpertId: string
    @Column({ type: 'varchar' }) directory: string
    @Column({ type: 'varchar' }) status: AgentPluginPublicationRecord['status']
    @Column({ type: 'jsonb', nullable: true }) receipt: AgentPluginPublicationReceipt | null
}
