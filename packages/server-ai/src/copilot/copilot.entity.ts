import { LegacyProviderRole, ICopilot, ICopilotModel, ICopilotProvider, TCopilotTokenUsage } from '@xpert-ai/contracts'
import { TenantOrganizationBaseEntity } from '@xpert-ai/server-core'
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsBoolean, IsJSON, IsNumber, IsOptional, IsString } from 'class-validator'
import { Check, Column, DeleteDateColumn, Entity, Index, JoinColumn, OneToOne, RelationId } from 'typeorm'
import { CopilotModel, CopilotProvider } from '../core/entities/internal'

const bigintNumberTransformer = {
    to: (value?: number | null) => value,
    from: (value: string | null) => (value !== null ? Number(value) : null)
}

@Entity('copilot')
@Index('IDX_copilot_private_creator', ['tenantId', 'organizationId', 'createdById'], {
    where: "visibility = 'private'"
})
@Check(
    'CHK_copilot_visibility',
    `visibility IS NULL
    OR (visibility = 'private' AND "tenantId" IS NOT NULL AND "organizationId" IS NOT NULL AND "createdById" IS NOT NULL)
    OR (visibility = 'organization' AND "organizationId" IS NOT NULL)
    OR (visibility = 'tenant' AND "organizationId" IS NULL)`
)
export class Copilot extends TenantOrganizationBaseEntity implements ICopilot {
    @Column({ type: 'varchar', nullable: true })
    visibility?: ICopilot['visibility']

    @DeleteDateColumn({ type: 'timestamptz', nullable: true })
    deletedAt?: Date | null

    @ApiPropertyOptional({ type: () => String })
    @IsString()
    @IsOptional()
    @Column({ length: 100, nullable: true })
    name?: string

    @ApiPropertyOptional({ type: () => Boolean })
    @IsBoolean()
    @IsOptional()
    @Column({ default: false })
    enabled?: boolean

    @ApiPropertyOptional({ type: () => String })
    @IsString()
    @IsOptional()
    @Column({ type: 'varchar', nullable: true, length: 10 })
    /** @deprecated Used only by legacy default migration/setup. */
    role: LegacyProviderRole

    @ApiPropertyOptional({ type: () => Boolean })
    @IsBoolean()
    @IsOptional()
    @Column({ nullable: true })
    showTokenizer?: boolean

    @ApiPropertyOptional({ type: () => Object })
    @IsJSON()
    @IsOptional()
    @Column({ type: 'json', nullable: true })
    options?: any

    @ApiPropertyOptional({ type: () => Number })
    @IsNumber()
    @IsOptional()
    @Column({ type: 'bigint', nullable: true, transformer: bigintNumberTransformer })
    tokenBalance?: number

    /*
    |--------------------------------------------------------------------------
    | @OneToOne 
    |--------------------------------------------------------------------------
    */
    @ApiProperty({ type: () => CopilotProvider })
    @OneToOne(() => CopilotProvider, (provider) => provider.copilot, { eager: true })
    @IsOptional()
    modelProvider?: ICopilotProvider

    @ApiProperty({ type: () => CopilotModel })
    @IsOptional()
    @OneToOne(() => CopilotModel, {
        eager: true,
        cascade: ['insert', 'update', 'remove', 'soft-remove', 'recover']
    })
    @JoinColumn()
    copilotModel?: ICopilotModel

    @ApiProperty({ type: () => String })
    @RelationId((it: Copilot) => it.copilotModel)
    @IsString()
    @Column({ nullable: true })
    readonly copilotModelId?: string

    // Temporary properties
    usage?: TCopilotTokenUsage

    // @AfterLoad()
    // afterLoadEntity?() {
    // 	this.secretKey = this.apiKey
    // 	WrapSecrets(this, this)
    // }
}
