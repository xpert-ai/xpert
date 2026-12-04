// Invariants: this is a global public-source snapshot, with no tenant or actor hooks.
// Redis leases coordinate fetches; refreshToken fences late database writes after lease loss.
import { Column, Entity, PrimaryColumn } from 'typeorm'

@Entity('plugin_marketplace_snapshot')
export class PluginMarketplaceSnapshot {
	@PrimaryColumn({ type: 'varchar', length: 64 })
	sourceKey: string

	@Column({ type: 'text' })
	sourceUrl: string

	@Column({ type: 'int', default: 0 })
	revision: number

	@Column({ type: 'jsonb', nullable: true })
	catalog: unknown | null

	@Column({ type: 'timestamptz', nullable: true })
	syncedAt: Date | null

	@Column({ type: 'timestamptz', nullable: true })
	nextScheduledAt: Date | null

	@Column({ type: 'timestamptz', nullable: true })
	retryAfter: Date | null

	@Column({ type: 'varchar', nullable: true })
	refreshToken: string | null

	@Column({ type: 'varchar', default: 'idle' })
	status: 'idle' | 'success' | 'failed'

	@Column({ type: 'varchar', nullable: true })
	errorCode: string | null
}
