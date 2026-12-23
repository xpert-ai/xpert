// Visibility covers all definition versions. Upstream permissions and immutable content are unchanged.
// Validate the entire bounded batch under row locks before applying any permission changes.
import { capabilityMethodFor } from '../shared/runtime/capability-method'
import { Injectable } from '@nestjs/common'
import { DataSource } from 'typeorm'
import { createHash } from 'node:crypto'
import { z } from 'zod/v3'
import {
    AnalyticsDefinitionAuthoringCapability,
    AnalyticsProviderRegistry,
    type AnalyticsDefinitionSharingApi,
    type AnalyticsDefinitionShareReference,
    type AnalyticsDefinitionShareState,
    type DataSourceActor
} from '@xpert-ai/plugin-sdk'
import { assertAuthoringUser } from '../shared/authoring-access'
import { AnalyticsDefinitionService } from './analytics-definition.service'
import { AnalyticsDefinition } from './analytics-definition.entity'
import { definitionError } from './analytics-definition.errors'

const referencesSchema = z
    .array(
        z
            .object({
                definitionId: z.string().uuid(),
                versionId: z.string().uuid(),
                providerId: z.string().min(1).max(160)
            })
            .strict()
    )
    .min(1)
    .max(100)
const consentSchema = z
    .object({
        confirmed: z.literal(true),
        definitions: z
            .array(
                z
                    .object({
                        definitionId: z.string().uuid(),
                        revision: z.string().regex(/^[a-f0-9]{64}$/)
                    })
                    .strict()
            )
            .min(1)
            .max(100)
    })
    .strict()
    .refine((input) => new Set(input.definitions.map((item) => item.definitionId)).size === input.definitions.length)

export function definitionSharingRevision(definition: AnalyticsDefinition): string {
    return createHash('sha256')
        .update(
            JSON.stringify([
                definition.id,
                definition.tenantId,
                definition.organizationId,
                definition.userId,
                definition.providerId,
                definition.name,
                definition.status,
                definition.visibility,
                definition.currentVersionId,
                definition.updatedAt
            ])
        )
        .digest('hex')
}

const CapabilityMethod = capabilityMethodFor(AnalyticsDefinitionAuthoringCapability, 'sharing')

@Injectable()
export class AnalyticsDefinitionSharingService implements AnalyticsDefinitionSharingApi {
    constructor(
        private readonly definitions: AnalyticsDefinitionService,
        private readonly db: DataSource,
        private readonly providers: AnalyticsProviderRegistry
    ) {}

    private providerIssue(definition: AnalyticsDefinition, actor: DataSourceActor): string | undefined {
        const provider = this.providers
            .list(actor.organizationId)
            .find(
                (item) =>
                    item.descriptor.id === definition.providerId && item.descriptor.sourceKinds.includes('definition')
            )
        if (!provider) return 'ANALYTICS_DEFINITION_UNAVAILABLE'
        if (provider.descriptor.sharing?.mode === 'owner_only')
            return provider.descriptor.sharing.reasonCode ?? 'ANALYTICS_DEFINITION_SHARE_UNSUPPORTED'
    }

    @CapabilityMethod({ access: 'read' })
    async inspect(
        actor: DataSourceActor,
        references: AnalyticsDefinitionShareReference[]
    ): Promise<AnalyticsDefinitionShareState[]> {
        const parsed = referencesSchema.safeParse(references)
        if (!parsed.success) throw definitionError('invalid')
        await this.definitions.authorize(actor)
        let authoring = true
        try {
            assertAuthoringUser()
        } catch {
            authoring = false
        }
        const result = new Map<string, AnalyticsDefinitionShareState>()
        for (const reference of parsed.data) {
            const { definition } = await this.definitions.version(reference.definitionId, reference.versionId, actor)
            if (definition.providerId !== reference.providerId) throw definitionError('unavailable')
            const reasonCode =
                this.providerIssue(definition, actor) ??
                (!authoring || definition.userId !== actor.userId ? 'ANALYTICS_DEFINITION_DENIED' : undefined)
            result.set(definition.id, {
                definitionId: definition.id,
                name: definition.name,
                revision: definitionSharingRevision(definition),
                visibility: definition.visibility,
                canShare: !reasonCode,
                ...(reasonCode ? { reasonCode } : {})
            })
        }
        return [...result.values()].sort((a, b) => a.definitionId.localeCompare(b.definitionId))
    }

    @CapabilityMethod({ access: 'write' })
    async authorizeOrganization(
        actor: DataSourceActor,
        input: Parameters<AnalyticsDefinitionSharingApi['authorizeOrganization']>[1]
    ): Promise<void> {
        const parsed = consentSchema.safeParse(input)
        if (!parsed.success) throw definitionError('invalid')
        assertAuthoringUser()
        await this.definitions.authorize(actor)
        const selected = [...parsed.data.definitions].sort((a, b) => a.definitionId.localeCompare(b.definitionId))
        await this.db.transaction(async (manager) => {
            const pending: AnalyticsDefinition[] = []
            for (const item of selected) {
                const definition = await manager.findOne(AnalyticsDefinition, {
                    where: { id: item.definitionId, ...actor },
                    lock: { mode: 'pessimistic_write' }
                })
                if (
                    !definition ||
                    definition.status !== 'active' ||
                    !definition.currentVersionId ||
                    this.providerIssue(definition, actor)
                )
                    throw definitionError('unavailable')
                if (definitionSharingRevision(definition) !== item.revision) throw definitionError('conflict')
                if (definition.visibility === 'private') pending.push(definition)
            }
            for (const definition of pending) {
                definition.visibility = 'organization'
                await manager.save(AnalyticsDefinition, definition)
            }
        })
    }
}
