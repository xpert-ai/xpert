import { EntityManager, IsNull, ObjectLiteral, SelectQueryBuilder } from 'typeorm'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AssistantAppointment } from '../../assistant-appointment/assistant-appointment.entity'
import { ChatConversation } from '../../chat-conversation/conversation.entity'
import { Connector } from '../../connector/connector.entity'
import { KnowledgeDocument } from '../../knowledge-document/document.entity'
import { Knowledgebase } from '../../knowledgebase/persistence/knowledgebase.entity'
import { ActionNotificationDelivery } from '../../user-notification/channels/notification-delivery.entity'
import { Xpert } from '../../xpert/xpert.entity'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { XpertWorkspace } from '../../xpert-workspace/workspace.entity'
import { XpertToolset } from '../../xpert-toolset/xpert-toolset.entity'
import { AppPlatformDelivery } from '../app-platform/app-platform-delivery.entity'
import { PluginApplicationInstallation as Installation } from '../plugin-application-installation.entity'
import { applicationReferences } from '../application/application-workspace-reset'

export async function businessImpact(manager: EntityManager, row: Installation) {
    const { projects, reference, delivery, settings } = applicationReferences(row)
    const [linkedProjects, appointments, activeAppointments, notifications, deliveries, hasSettings] =
        await Promise.all([
            manager.count(XpertProject, projects),
            manager.countBy(AssistantAppointment, reference),
            manager.countBy(AssistantAppointment, { ...reference, endsAt: IsNull() }),
            manager.countBy(ActionNotificationDelivery, reference),
            delivery ? manager.countBy(AppPlatformDelivery, delivery) : 0,
            manager.existsBy(Installation, settings)
        ])
    const savedSettings = hasSettings || !!row.notifications
    return {
        linkedProjects,
        appointments,
        activeAppointments,
        notifications,
        deliveries,
        savedSettings,
        retained: !!(linkedProjects || appointments || notifications || deliveries || savedSettings)
    }
}

function resources(manager: EntityManager, workspaceId: string) {
    const owned = <T extends ObjectLiteral>(query: SelectQueryBuilder<T>) =>
        query.withDeleted().where('resource.workspaceId = :workspaceId', { workspaceId })
    return {
        assistants: owned(manager.createQueryBuilder(Xpert, 'resource')),
        knowledgebases: owned(manager.createQueryBuilder(Knowledgebase, 'resource')),
        toolsets: owned(manager.createQueryBuilder(XpertToolset, 'resource')),
        connectors: owned(manager.createQueryBuilder(Connector, 'resource'))
    }
}

export async function resourceCounts(manager: EntityManager, workspaceId: string) {
    const queries = resources(manager, workspaceId)
    const [assistants, knowledgebases, toolsets, connectors] = await Promise.all([
        queries.assistants.getCount(),
        queries.knowledgebases.getCount(),
        queries.toolsets.getCount(),
        queries.connectors.getCount()
    ])
    return { assistants, knowledgebases, toolsets, connectors }
}

/** Aggregate IDs in the database. No document titles, content or assistant IDs leave this boundary. */
async function inventory<T extends ObjectLiteral>(
    manager: EntityManager,
    query: SelectQueryBuilder<T>,
    lock: boolean,
    privateContent = false
) {
    const ids = query.select('resource.id', 'id')
    // A shared assistant may have conversations in other contexts. Bind the full effect to the
    // review but never disclose cross-organization counts to the workspace administrator.
    if (privateContent)
        ids.addSelect(
            'resource.tenantId = :tenant AND resource.organizationId = :organization',
            'visible'
        ).setParameters({ tenant: RequestContext.currentTenantId(), organization: RequestContext.getOrganizationId() })
    if (lock) ids.orderBy('resource.id').setLock('pessimistic_write')
    const result = await manager
        .createQueryBuilder()
        .select(
            privateContent
                ? 'CASE WHEN bool_or(affected.visible IS NOT TRUE) THEN NULL ELSE COUNT(*)::int END'
                : 'COUNT(*)::int',
            'count'
        )
        .addSelect(
            "encode(sha256(convert_to(string_agg(affected.id::text, ',' ORDER BY affected.id), 'UTF8')), 'hex')",
            'revision'
        )
        .from('(' + ids.getQuery() + ')', 'affected')
        .setParameters(ids.getParameters())
        .getRawOne<{ count: number; revision: string | null }>()
    if (!result) throw new Error('Missing application resource aggregate')
    return result
}

/** Include other directly owned resources (environments, tables, workflows, etc.) without counting shared links. */
async function additionalResources(manager: EntityManager, workspaceId: string, lock: boolean) {
    const named = new Set<unknown>([Xpert, Knowledgebase, XpertToolset, Connector])
    const tables = manager.connection.entityMetadatas
        .filter(
            (metadata) =>
                !named.has(metadata.target) &&
                metadata.columns.some((column) => column.propertyName === 'id') &&
                metadata.foreignKeys.some(
                    (key) =>
                        key.referencedEntityMetadata.target === XpertWorkspace &&
                        key.onDelete === 'CASCADE' &&
                        key.columns.some((column) => column.propertyName === 'workspaceId')
                )
        )
        .sort((a, b) => a.tablePath.localeCompare(b.tablePath))
    const entries: { table: string; count: number; revision: string | null }[] = []
    for (const table of tables) {
        const query = manager
            .createQueryBuilder(table.target, 'resource')
            .withDeleted()
            .where('resource.workspaceId = :workspaceId', { workspaceId })
        entries.push({ table: table.tablePath, ...(await inventory(manager, query, lock)) })
    }
    return entries
}

/** Lock parents first during confirmation, so new dependent rows cannot slip past the final snapshot. */
export async function resetResources(manager: EntityManager, workspaceId: string, lock: boolean) {
    const owned = resources(manager, workspaceId)
    const assistants = await inventory(manager, owned.assistants.clone(), lock)
    const knowledgebases = await inventory(manager, owned.knowledgebases.clone(), lock)
    const toolsets = await inventory(manager, owned.toolsets, lock)
    const connectors = await inventory(manager, owned.connectors, lock)
    const additional = await additionalResources(manager, workspaceId, lock)
    const conversations = await inventory(
        manager,
        manager
            .createQueryBuilder(ChatConversation, 'resource')
            .withDeleted()
            .where('resource.xpertId IN (' + owned.assistants.select('resource.id').getQuery() + ')', { workspaceId }),
        lock,
        true
    )
    const documents = await inventory(
        manager,
        manager
            .createQueryBuilder(KnowledgeDocument, 'resource')
            .withDeleted()
            .where('resource.knowledgebaseId IN (' + owned.knowledgebases.select('resource.id').getQuery() + ')', {
                workspaceId
            }),
        lock,
        true
    )
    return {
        resources: {
            assistants: assistants.count,
            knowledgebases: knowledgebases.count,
            toolsets: toolsets.count,
            connectors: connectors.count,
            other: additional.reduce((sum, item) => sum + item.count, 0),
            conversations: conversations.count,
            documents: documents.count
        },
        revisions: {
            named: [assistants, knowledgebases, toolsets, connectors, conversations, documents].map(
                ({ revision }) => revision
            ),
            additional
        }
    }
}
