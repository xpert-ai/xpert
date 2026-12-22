import { ApiPrincipalResourceScope, IApiKey } from '@xpert-ai/contracts'
import { ApiProperty } from '@nestjs/swagger'
import { IsString, IsOptional } from 'class-validator'
import { differenceInMinutes } from 'date-fns'
import { AfterLoad, Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm'
import { TenantOrganizationBaseEntity, User } from '../core/entities/internal'

@Entity('api_key')
@Index('IDX_api_key_token', ['token'], { unique: true })
@Index('IDX_api_key_user', ['tenantId', 'organizationId', 'userId'])
@Index('IDX_api_key_scope', ['tenantId', 'organizationId', 'resourceScope'])
export class ApiKey extends TenantOrganizationBaseEntity implements IApiKey {
	@ApiProperty({ type: () => String })
	@Column()
	token: string

	@Column({ type: 'varchar', length: 20, nullable: true })
	prefix?: string | null

	@Column({ type: 'timestamptz', nullable: true })
	revokedAt?: Date | null

	@ApiProperty({ type: () => String })
	@IsString()
	@IsOptional()
	@Column({ nullable: true })
	name?: string

	@Column({ type: 'jsonb', nullable: true })
	resourceScope: ApiPrincipalResourceScope | null

	@ApiProperty({
		type: 'string',
		format: 'date-time',
		example: '2024-11-21T06:20:32.232Z'
	})
	@Column({
		type: 'timestamptz',
		nullable: true
	})
	validUntil?: Date

	expired?: boolean

	@ApiProperty({
		type: 'string',
		format: 'date-time',
		example: '2024-11-21T06:20:32.232Z'
	})
	@Column({
		type: 'timestamptz',
		nullable: true
	})
	lastUsedAt?: Date

	@Column({ type: 'uuid' })
	userId: string

	@ManyToOne(() => User, { nullable: false })
	@JoinColumn()
	user?: User

	/**
	 * Called after entity is loaded.
	 */
	@AfterLoad()
	afterLoadEntity?() {
		this.expired = this.validUntil && differenceInMinutes(new Date(), this.validUntil) > 0
	}
}
