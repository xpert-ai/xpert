// Operators migrate only resources derived from a delivery's ready installation.
// Rebuilds run with the beneficiary's current domain grants; no workspace grants
// are fabricated. Validate the entire plan before starting; shared libraries use
// the owning installation's embedding configuration. Adoption waits for promotion.
import { Injectable } from '@nestjs/common'
import { CommandBus } from '@nestjs/cqrs'
import { DataSource } from 'typeorm'
import {
    AIPermissionsEnum,
    AiModelTypeEnum,
    AppPlatformApp,
    AppPlatformConfiguration,
    KnowledgebaseStatusEnum
} from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity } from '@xpert-ai/server-core'
import { Knowledgebase } from '../../knowledgebase/persistence/knowledgebase.entity'
import { KnowledgebaseService } from '../../knowledgebase/management/knowledgebase.service'
import { CopilotModel } from '../../copilot-model/copilot-model.entity'
import { PluginApplicationInstallation } from '../plugin-application-installation.entity'
import { AppPlatformDelivery } from './app-platform-delivery.entity'
import { PlatformModelsService } from './platform-models.service'
import { platformFailure } from './platform-error'
import { PlatformResourceBinding } from './platform-resource-binding.entity'

type EmbeddingTarget = { copilotId: string; model: string; modelType: AiModelTypeEnum.TEXT_EMBEDDING }
type Migration = { knowledgebase: Knowledgebase; target: EmbeddingTarget }

function targetKey(target: EmbeddingTarget) {
    return `${target.copilotId}/${encodeURIComponent(target.model)}`
}

@Injectable()
export class PlatformEmbeddingMigrationService {
    constructor(
        private readonly database: DataSource,
        private readonly commands: CommandBus,
        private readonly models: PlatformModelsService,
        private readonly knowledgebases: KnowledgebaseService
    ) {}

    async migrate(delivery: AppPlatformDelivery, next: AppPlatformConfiguration, start: boolean) {
        const changed = next.definition.apps.filter((app) => {
            if (!app.enabled) return false
            const state = delivery.apps.find((item) => item.key === app.key)
            // A never-attempted installation has no index. A failed/running attempt may
            // have persisted resources even before its installation ID was recorded.
            if (
                !state?.installationId &&
                (!state || (state.attempts === 0 && ['pending', 'disabled', 'blocked'].includes(state.status)))
            )
                return false
            const previous = delivery.configuration.definition.apps.find((item) => item.key === app.key)
            return (
                !previous ||
                !previous.enabled ||
                state?.status === 'disabled' ||
                JSON.stringify(
                    delivery.configuration.environment.configurations[previous.configurationRef].embedding
                ) !== JSON.stringify(next.environment.configurations[app.configurationRef].embedding)
            )
        })
        if (!changed.length) return { ready: true, resources: [] }
        const identity = await this.commands.execute(
            new ResolveExecutionIdentityCommand({
                kind: 'user',
                tenantId: delivery.tenantId,
                organizationId: delivery.organizationId,
                userId: delivery.userId
            })
        )
        return runWithExecutionIdentity(identity, async () => {
            if (!RequestContext.hasPermission(AIPermissionsEnum.APPLICATION_USE))
                throw platformFailure('application_user_unavailable', 403)
            const plan = await this.plan(delivery, next, changed)
            const results: Array<{ id: string; status: string; ready: boolean }> = []
            for (const { knowledgebase, target } of plan) {
                let kb = knowledgebase
                const matches = (model: Knowledgebase['copilotModel']) =>
                    model?.model === target.model &&
                    model.copilotId === target.copilotId &&
                    model.modelType === AiModelTypeEnum.TEXT_EMBEDDING
                const ready = () =>
                    kb.status === KnowledgebaseStatusEnum.READY &&
                    !!kb.embeddingModelFingerprint &&
                    matches(kb.copilotModel) &&
                    !kb.pendingCopilotModelId
                if (start && !ready() && kb.status !== KnowledgebaseStatusEnum.REBUILDING) {
                    kb = matches(kb.pendingCopilotModel)
                        ? await this.knowledgebases.startEmbeddingRebuild(kb.id, { embeddingBatchSize: 4 })
                        : await this.knowledgebases.updateKnowledgebase(kb.id, {
                              copilotModel: Object.assign(new CopilotModel(), target),
                              parserConfig: { ...kb.parserConfig, embeddingBatchSize: 4 }
                          })
                }
                results.push({ id: kb.id, status: kb.status, ready: ready() })
            }
            return { ready: results.every((item) => item.ready), resources: results }
        })
    }

    private async plan(delivery: AppPlatformDelivery, next: AppPlatformConfiguration, changed: AppPlatformApp[]) {
        const installations = new Map<string, PluginApplicationInstallation>()
        const targets = new Map<string, EmbeddingTarget>()
        const plan = new Map<string, Migration>()
        const installationFor = async (appKey: string) => {
            if (installations.has(appKey)) return installations.get(appKey)
            const app = next.definition.apps.find((item) => item.key === appKey)
            const state = delivery.apps.find((item) => item.key === appKey)
            if (
                !app?.enabled ||
                !state?.installationId ||
                state.updateOperationId ||
                (state.status !== 'ready' && state.status !== 'disabled')
            )
                throw platformFailure('application_update_conflict', 409)
            const installation = await this.database.getRepository(PluginApplicationInstallation).findOneBy({
                id: state.installationId,
                tenantId: delivery.tenantId,
                organizationId: delivery.organizationId,
                pluginName: app.appRef.pluginName,
                appName: app.appRef.appName,
                status: 'ready'
            })
            if (!installation?.workspaceId) throw platformFailure('application_binding_not_ready', 409)
            installations.set(appKey, installation)
            return installation
        }
        const targetFor = async (appKey: string) => {
            if (targets.has(appKey)) return targets.get(appKey)
            const app = next.definition.apps.find((item) => item.key === appKey)
            const config = next.environment.configurations[app.configurationRef]
            if (!config.embedding) throw platformFailure('application_resource_migration_required', 409)
            const resolved = await this.models.resolve(delivery.tenantId, delivery.organizationId, config)
            const selected = resolved.billingModels.find(
                (item) =>
                    item.modelType === AiModelTypeEnum.TEXT_EMBEDDING &&
                    `${item.copilotId}/${encodeURIComponent(item.model)}` === resolved.embeddingModelId
            )
            if (!selected?.copilotId || !selected.model) throw platformFailure('application_model_binding_unavailable')
            const target: EmbeddingTarget = {
                copilotId: selected.copilotId,
                model: selected.model,
                modelType: AiModelTypeEnum.TEXT_EMBEDDING
            }
            targets.set(appKey, target)
            return target
        }
        const ownerFor = async (
            appKey: string,
            resource: string,
            id: string,
            visited = new Set<string>()
        ): Promise<string> => {
            const ref = `${appKey}:${resource}`
            if (visited.has(ref)) throw platformFailure('application_binding_not_ready', 409)
            visited.add(ref)
            const installation = await installationFor(appKey)
            if (installation.resourceRefs?.[`knowledgebase:${resource}`] !== id)
                throw platformFailure('application_binding_not_ready', 409)
            const sharedId = installation.resourceRefs?.[`shared:knowledgebase:${resource}`]
            const binding = next.definition.bindings.find(
                (item) => item.to.app === appKey && item.to.resource === resource
            )
            if (!sharedId && !binding) return appKey
            if (sharedId !== id || !binding) throw platformFailure('application_binding_not_ready', 409)
            const persisted = await this.database.getRepository(PlatformResourceBinding).findOneBy({
                deliveryId: delivery.id,
                tenantId: delivery.tenantId,
                organizationId: delivery.organizationId,
                consumerApp: appKey,
                resourceKey: resource,
                knowledgebaseId: id
            })
            if (!persisted) throw platformFailure('application_binding_not_ready', 409)
            return ownerFor(binding.from.app, binding.from.resource, id, visited)
        }
        for (const app of changed) {
            const installation = await installationFor(app.key)
            for (const [key, id] of Object.entries(installation.resourceRefs ?? {})) {
                if (!key.startsWith('knowledgebase:')) continue
                const owner = await ownerFor(app.key, key.slice('knowledgebase:'.length), id)
                const ownerInstallation = await installationFor(owner)
                const target = await targetFor(owner)
                const existing = plan.get(id)
                if (existing) {
                    if (
                        targetKey(existing.target) !== targetKey(target) ||
                        existing.knowledgebase.workspaceId !== ownerInstallation.workspaceId
                    )
                        throw platformFailure('application_resource_migration_required', 409)
                    continue
                }
                const kb = await this.database.getRepository(Knowledgebase).findOne({
                    where: {
                        id,
                        tenantId: delivery.tenantId,
                        organizationId: delivery.organizationId,
                        workspaceId: ownerInstallation.workspaceId
                    },
                    relations: ['copilotModel', 'pendingCopilotModel']
                })
                if (!kb) throw platformFailure('application_binding_not_ready', 409)
                if (
                    kb.pendingCopilotModelId &&
                    (!kb.pendingCopilotModel ||
                        kb.pendingCopilotModel.model !== target.model ||
                        kb.pendingCopilotModel.copilotId !== target.copilotId ||
                        kb.pendingCopilotModel.modelType !== target.modelType)
                )
                    throw platformFailure('application_update_conflict', 409)
                plan.set(id, { knowledgebase: kb, target })
            }
        }
        return [...plan.values()]
    }
}
