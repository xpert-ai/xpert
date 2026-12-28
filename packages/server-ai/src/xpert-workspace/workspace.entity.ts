import {
    IEnvironment,
    IUser,
    IXpertWorkspace,
    TXpertWorkspaceCapabilities,
    TXpertWorkspaceSettings,
    TXpertWorkspaceStatus
} from '@xpert-ai/contracts'
import { TenantOrganizationBaseEntity, User } from '@xpert-ai/server-core'
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsJSON, IsOptional, IsString } from 'class-validator'
import { Column, Entity, Index, JoinColumn, JoinTable, ManyToMany, ManyToOne, OneToMany, RelationId } from 'typeorm'

@Entity('xpert_workspace')
@Index('IDX_xpert_workspace_project_id', ['projectId'], { unique: true, where: '"projectId" IS NOT NULL' })
export class XpertWorkspace extends TenantOrganizationBaseEntity implements IXpertWorkspace {
    @ApiPropertyOptional({ type: () => String })
    @IsString()
    @Column()
    name: string

    @ApiPropertyOptional({ type: () => String })
    @IsString()
    @IsOptional()
    @Column({ nullable: true, length: 500 })
    description?: string

    @ApiPropertyOptional({ type: () => String })
    @IsString()
    @IsOptional()
    @Column({ type: 'varchar', nullable: true })
    status: TXpertWorkspaceStatus

    @ApiPropertyOptional({ type: () => Object })
    @IsJSON()
    @IsOptional()
    @Column({ type: 'json', nullable: true })
    settings?: TXpertWorkspaceSettings

    capabilities?: TXpertWorkspaceCapabilities

    isTenantShared?: boolean

    /*
    |--------------------------------------------------------------------------
    | @ManyToOne 
    |--------------------------------------------------------------------------
    */

    @ApiProperty({ type: () => User })
    @ManyToOne(() => User)
    @JoinColumn()
    owner?: IUser

    @ApiProperty({ type: () => String })
    @RelationId((it: XpertWorkspace) => it.owner)
    @IsString()
    @Column({ nullable: true })
    ownerId: string

    /** Project selected by the workspace-management capability. This is independent from XpertProject.workspaceId. */
    @ApiPropertyOptional({ type: () => String, readOnly: true })
    @IsString()
    @IsOptional()
    @Column({ type: 'uuid', nullable: true })
    projectId?: string | null

    /*
    |--------------------------------------------------------------------------
    | @OneToMany
    |--------------------------------------------------------------------------
    */
    @ApiPropertyOptional({ type: () => Object, isArray: true })
    @IsOptional()
    @OneToMany<IEnvironment>('Environment', 'workspace', {
        cascade: ['insert', 'update', 'remove', 'soft-remove', 'recover']
    })
    environments?: IEnvironment[] | null

    /*
    |--------------------------------------------------------------------------
    | @ManyToMany 
    |--------------------------------------------------------------------------
    */
    // Workspace's members
    @ManyToMany(() => User)
    @JoinTable({
        name: 'xpert_workspace_member'
    })
    members?: IUser[]
}
