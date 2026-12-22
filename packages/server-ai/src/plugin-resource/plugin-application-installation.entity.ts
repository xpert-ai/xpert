import { applicationNotificationSettingsSchema, type ApplicationNotificationSettings } from '@xpert-ai/contracts'
import { roleSharingReceipts, type RoleSharingReceipts } from './role-sharing/receipt.schema'
import { organizationSettingsSchema } from './application-setup/organization-settings.schema'
import { applicationReleaseSchema, type ApplicationRelease } from './application-update/application-update.schema'
import {
    IPluginApplicationInstallation,
    OrganizationApplicationSettings,
    PLUGIN_APPLICATION_INSTALLATION_STATUS,
    PluginApplicationInstallationStatus,
    PluginApplicationScope
} from '@xpert-ai/contracts'
import { TenantOrganizationBaseEntity } from '@xpert-ai/server-core'
import { Check, Column, DeleteDateColumn, Entity, ForeignKey, Index } from 'typeorm'

/**
 * Control-plane record for one governed plugin App installation.
 * The unique scope key is the database concurrency lock that prevents duplicate
 * resources when users retry or initialize from multiple browser sessions.
 */
@Entity('plugin_application_installation')
@Check(
    'CHK_plugin_application_personal_owner',
    `"declaredScope" <> 'personal' OR ("ownerUserId" IS NOT NULL AND "organizationId" IS NOT NULL AND "scopeKey" = 'personal:' || "organizationId"::text || ':' || "ownerUserId"::text)`
)
@ForeignKey('user', ['ownerUserId'], ['id'], { name: 'FK_plugin_application_owner', onDelete: 'RESTRICT' })
@Index('IDX_plugin_application_owner', ['tenantId', 'organizationId', 'ownerUserId'])
@Index('IDX_plugin_application_active_scope', ['tenantId', 'pluginName', 'appName', 'scopeKey'], {
    unique: true,
    where: '"archivedAt" IS NULL'
})
@Index(['tenantId', 'organizationId', 'status'])
export class PluginApplicationInstallation
    extends TenantOrganizationBaseEntity
    implements IPluginApplicationInstallation
{
    /** Only explicit historical queries may read a retired installation. */
    @DeleteDateColumn({ type: 'timestamptz', nullable: true, select: false })
    archivedAt?: Date | null

    @Column({
        type: 'jsonb',
        nullable: true,
        transformer: {
            to: (value: ApplicationRelease | null) => value,
            from: (value: unknown) => (value == null ? null : applicationReleaseSchema.parse(value))
        }
    })
    updateRelease?: ApplicationRelease | null

    @Column({
        type: 'jsonb',
        nullable: true,
        select: false,
        transformer: {
            to: (value: RoleSharingReceipts | null) => value,
            from: (value: unknown) => (value == null ? null : roleSharingReceipts.parse(value))
        }
    })
    roleSharing?: RoleSharingReceipts | null

    @Column({
        type: 'jsonb',
        nullable: true,
        transformer: {
            to: (value: ApplicationNotificationSettings | null) => value,
            from: (value: unknown) => (value == null ? null : applicationNotificationSettingsSchema.parse(value))
        }
    })
    notifications?: ApplicationNotificationSettings | null

    @Column()
    pluginName: string

    @Column()
    appName: string

    @Column({ type: 'varchar' })
    declaredScope: PluginApplicationScope

    @Column({ type: 'uuid', nullable: true })
    ownerUserId?: string | null

    @Column()
    scopeKey: string

    @Column({ type: 'varchar', default: PLUGIN_APPLICATION_INSTALLATION_STATUS.INITIALIZING })
    status: PluginApplicationInstallationStatus

    @Column({ nullable: true })
    pluginVersion?: string | null

    @Column({ nullable: true })
    templateId?: string | null

    @Column({ nullable: true })
    templateVersion?: string | null

    @Column({ nullable: true })
    operationId?: string | null

    @Column({ nullable: true })
    workspaceId?: string | null

    @Column({ nullable: true })
    xpertId?: string | null

    @Column({ type: 'jsonb', nullable: true })
    knowledgebaseIds?: string[] | null

    @Column({
        type: 'jsonb',
        nullable: true,
        select: false,
        transformer: {
            to: (settings: OrganizationApplicationSettings | null) => settings,
            from: (raw: unknown) => (raw == null ? null : organizationSettingsSchema.parse(raw))
        }
    })
    organizationSettings?: OrganizationApplicationSettings | null

    @Column({ type: 'jsonb', nullable: true })
    resourceRefs?: Record<string, string> | null

    @Column({ nullable: true })
    errorCode?: string | null

    @Column({ type: 'text', nullable: true })
    errorMessage?: string | null
}
