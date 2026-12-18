import { Column, Entity, PrimaryColumn } from 'typeorm'

/** One public catalog per configured source, independent of tenant data and audit hooks. */
@Entity('plugin_marketplace_public_snapshot')
export class PluginMarketplacePublicSnapshot {
	@PrimaryColumn({
		name: 'source_key',
		type: 'varchar',
		length: 64,
		primaryKeyConstraintName: 'plugin_marketplace_public_snapshot_pkey'
	})
	sourceKey: string

	@Column({ type: 'jsonb' })
	catalog: unknown

	@Column({ name: 'fetched_at', type: 'timestamptz' })
	fetchedAt: Date
}
