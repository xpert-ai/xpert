import {
    ICopilotModel,
    IKnowledgebase,
    IStorageFile,
    IUser,
    IXpert,
    IXpertProject,
    IXpertProjectTask,
    IXpertProjectActivity,
    IXpertProjectAsset,
    IXpertProjectAutomation,
    IXpertProjectPlan,
    IXpertProjectMembership,
    IXpertProjectVCS,
    IXpertToolset,
    IXpertWorkspace,
    TAvatar,
    TXpertProjectSettings,
    TXpertProjectStatus
} from '@xpert-ai/contracts'
import { StorageFile, TenantOrganizationBaseEntity, User } from '@xpert-ai/server-core'
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger'
import { IsJSON, IsOptional, IsString } from 'class-validator'
import {
    Column,
    Entity,
    Index,
    JoinColumn,
    JoinTable,
    ManyToMany,
    ManyToOne,
    OneToMany,
    OneToOne,
    RelationId
} from 'typeorm'
import {
    CopilotModel,
    Knowledgebase,
    Xpert,
    XpertProjectTask,
    XpertToolset,
    XpertWorkspace
} from '../../core/entities/internal'
import { XpertProjectVCS } from './project-vcs.entity'
import { XpertProjectActivity } from './project-activity.entity'
import { XpertProjectAsset } from './project-asset.entity'
import { XpertProjectAutomation } from './project-automation.entity'
import { XpertProjectPlan } from './project-plan.entity'
import { XpertProjectMembership } from './project-membership.entity'

@Entity('xpert_project')
@Index('IDX_project_application_type', ['tenantId', 'organizationId', 'applicationKey', 'projectTypeKey', 'status'])
export class XpertProject extends TenantOrganizationBaseEntity implements IXpertProject {
    @Column({ type: 'boolean', default: false })
    isPublic: boolean

    @Column({ type: 'varchar', length: 320, nullable: true })
    applicationKey?: string | null

    @Column({ type: 'varchar', length: 100, nullable: true })
    projectTypeKey?: string | null

    @Column({ type: 'uuid', nullable: true })
    applicationInstallationId?: string | null

    @Column({ type: 'jsonb', nullable: true })
    projectTypeSnapshot?: IXpertProject['projectTypeSnapshot']

    @ApiPropertyOptional({ type: () => String })
    @IsString()
    @Column()
    name: string

    @ApiPropertyOptional({ type: () => Object })
    @IsString()
    @IsOptional()
    @Column({ type: 'json', nullable: true })
    avatar?: TAvatar

    @ApiPropertyOptional({ type: () => String })
    @IsString()
    @IsOptional()
    @Column({ nullable: true })
    description?: string

    @ApiPropertyOptional({ type: () => String })
    @IsString()
    @IsOptional()
    @Column({ type: 'varchar', nullable: true })
    status: TXpertProjectStatus

    @ApiPropertyOptional({ type: () => Object })
    @IsJSON()
    @IsOptional()
    @Column({ type: 'json', nullable: true })
    settings?: TXpertProjectSettings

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
    @RelationId((it: XpertProject) => it.owner)
    @IsString()
    @Column({ nullable: true })
    ownerId: string

    @ApiProperty({ type: () => XpertWorkspace, readOnly: true })
    @ManyToOne(() => XpertWorkspace, {
        nullable: true,
        onUpdate: 'CASCADE',
        // Projects are delivery records and must survive Workspace archival
        // or deletion attempts. Workspace migration is an explicit operation.
        onDelete: 'RESTRICT'
    })
    @JoinColumn()
    @IsOptional()
    workspace?: IXpertWorkspace

    @ApiProperty({ type: () => String, readOnly: true })
    @RelationId((it: XpertProject) => it.workspace)
    @IsString()
    @IsOptional()
    @Column({ nullable: true })
    workspaceId?: string

    /*
    |--------------------------------------------------------------------------
    | @OneToOne
    |--------------------------------------------------------------------------
    */
    // Copilot Model
    @ApiProperty({ type: () => CopilotModel })
    @OneToOne(() => CopilotModel, {
        nullable: true,
        cascade: ['insert', 'update', 'remove', 'soft-remove', 'recover']
    })
    @JoinColumn()
    copilotModel?: ICopilotModel

    @ApiProperty({ type: () => String })
    @RelationId((it: XpertProject) => it.copilotModel)
    @IsString()
    @Column({ nullable: true })
    copilotModelId?: string

    // VCS
    @ApiProperty({ type: () => XpertProjectVCS })
    @OneToOne(() => XpertProjectVCS, {
        nullable: true,
        cascade: ['insert', 'update', 'remove', 'soft-remove', 'recover']
    })
    @JoinColumn()
    vcs?: IXpertProjectVCS

    @ApiProperty({ type: () => String })
    @RelationId((it: XpertProject) => it.vcs)
    @IsString()
    @Column({ nullable: true })
    vcsId?: string

    /*
    |--------------------------------------------------------------------------
    | @OneToMany 
    |--------------------------------------------------------------------------
    */
    @ApiPropertyOptional({ type: () => XpertProjectTask, isArray: true })
    @IsOptional()
    @OneToMany(() => XpertProjectTask, (_) => _.project, {
        cascade: ['insert', 'update', 'remove', 'soft-remove', 'recover']
    })
    tasks?: IXpertProjectTask[] | null

    @ApiPropertyOptional({ type: () => XpertProjectPlan, isArray: true })
    @OneToMany(() => XpertProjectPlan, (_) => _.project, { cascade: ['insert', 'update', 'remove'] })
    plans?: IXpertProjectPlan[]

    @ApiPropertyOptional({ type: () => XpertProjectActivity, isArray: true })
    @OneToMany(() => XpertProjectActivity, (_) => _.project, { cascade: ['insert', 'update', 'remove'] })
    activities?: IXpertProjectActivity[]

    @ApiPropertyOptional({ type: () => XpertProjectAsset, isArray: true })
    @OneToMany(() => XpertProjectAsset, (_) => _.project, { cascade: ['insert', 'update', 'remove'] })
    assets?: IXpertProjectAsset[]

    @ApiPropertyOptional({ type: () => XpertProjectAutomation, isArray: true })
    @OneToMany(() => XpertProjectAutomation, (_) => _.project, { cascade: ['insert', 'update', 'remove'] })
    automations?: IXpertProjectAutomation[]

    @ApiPropertyOptional({ type: () => XpertProjectMembership, isArray: true })
    @OneToMany(() => XpertProjectMembership, (membership) => membership.project)
    memberships?: IXpertProjectMembership[]

    /*
    |--------------------------------------------------------------------------
    | @ManyToMany 
    |--------------------------------------------------------------------------
    */
    /** @deprecated Legacy relation. Use memberships and the Project membership API; no startup backfill is performed. */
    @ManyToMany(() => User)
    @JoinTable({
        name: 'xpert_project_member'
    })
    members?: IUser[]

    // Project's xperts
    @ManyToMany(() => Xpert)
    @JoinTable({
        name: 'xpert_project_xpert'
    })
    xperts?: IXpert[]

    // Project's attachments files
    @ManyToMany(() => StorageFile)
    @JoinTable({
        name: 'xpert_project_attachment'
    })
    attachments?: IStorageFile[]

    // Project's tools
    @ManyToMany(() => XpertToolset)
    @JoinTable({
        name: 'xpert_project_toolset'
    })
    toolsets?: IXpertToolset[]

    // Project's knowledges
    @ManyToMany(() => Knowledgebase)
    @JoinTable({
        name: 'xpert_project_knowledgebase'
    })
    knowledges?: IKnowledgebase[]
}
