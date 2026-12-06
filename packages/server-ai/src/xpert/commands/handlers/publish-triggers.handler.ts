import { IWFNTrigger, IXpert, STATE_VARIABLE_HUMAN, TXpertGraph, WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { getErrorMessage } from '@xpert-ai/server-common'
import { Logger } from '@nestjs/common'
import { CommandBus, CommandHandler, ICommandHandler } from '@nestjs/cqrs'
import {
    AGENT_CHAT_DISPATCH_MESSAGE_TYPE,
    AgentChatDispatchPayload,
    HandoffMessage,
    IWorkflowTriggerStrategy,
    WorkflowTriggerRegistry
} from '@xpert-ai/plugin-sdk'
import { HandoffQueueService } from '../../../handoff/message-queue.service'
import { captureRequestContext, runWithCapturedRequestContext } from '../../../shared/request-context'
import type { RequestContextSnapshot } from '../../../shared/request-context'
import { XpertEnqueueTriggerDispatchCommand } from '../enqueue-trigger-dispatch.command'
import { XpertPublishTriggersCommand } from '../publish-triggers.command'

interface TriggerSnapshot {
    provider: string
    configHash: string
    trigger: IWFNTrigger
}

interface TriggerDelta {
    added: TriggerSnapshot[]
    removed: TriggerSnapshot[]
    changed: Array<{
        previous: TriggerSnapshot
        current: TriggerSnapshot
    }>
    unchanged: TriggerSnapshot[]
}

/**
 * Reconciles trigger publication using delta between previous and current graphs.
 *
 * If `previousGraph` is missing, all current triggers are treated as added.
 * If `previousGraph` exists, only removed/changed triggers are stopped, only added/changed triggers are published,
 * and unchanged triggers are skipped.
 *
 * Provider filtering is applied before diffing, so reconciliation only affects selected providers.
 * With `strict=true`, provider lookup/stop/publish failures throw immediately.
 * With `strict=false`, failures are logged and reconciliation continues.
 *
 * For changed triggers, reconciliation uses `stop -> publish`.
 * When changed publish fails, rollback (`publish` previous config) is attempted as best effort.
 * Trigger identity is provider name (`trigger.from`), which relies on upstream workflow validation
 * to keep one trigger node per provider.
 */
@CommandHandler(XpertPublishTriggersCommand)
export class XpertPublishTriggersHandler implements ICommandHandler<XpertPublishTriggersCommand> {
    readonly #logger = new Logger(XpertPublishTriggersHandler.name)

    constructor(
        private readonly triggerRegistry: WorkflowTriggerRegistry,
        private readonly commandBus: CommandBus,
        private readonly handoffQueue: HandoffQueueService
    ) {}

    public async execute(command: XpertPublishTriggersCommand): Promise<void> {
        const { xpert, options } = command
        const strict = options?.strict ?? false
        const providers = options?.providers?.length ? new Set(options.providers) : null
        const requestContext = captureRequestContext({
            user: options?.context?.user,
            tenantId: options?.context?.tenantId ?? xpert.tenantId,
            organizationId: options?.context?.organizationId ?? xpert.organizationId,
            language: options?.context?.language
        })

        const previousSnapshots = this.buildTriggerSnapshotMap(options?.previousGraph, providers)
        const currentSnapshots = this.buildTriggerSnapshotMap(
            xpert.active === false ? undefined : xpert.graph,
            providers
        )
        const delta = this.diffTriggers(previousSnapshots, currentSnapshots)

        for (const removed of delta.removed) {
            const provider = this.resolveProvider(removed.provider, xpert.id, strict)
            if (!provider) {
                continue
            }

            try {
                await this.stopTriggerWithProvider(provider, xpert, removed.trigger)
            } catch (error) {
                if (strict) {
                    throw error
                }
                this.#logger.warn(
                    `Stop trigger "${removed.provider}" failed for xpert "${xpert.id}": ${getErrorMessage(error)}`
                )
            }
        }

        for (const changed of delta.changed) {
            const provider = this.resolveProvider(changed.current.provider, xpert.id, strict)
            if (!provider) {
                continue
            }

            try {
                await this.stopTriggerWithProvider(provider, xpert, changed.previous.trigger)
            } catch (error) {
                if (strict) {
                    throw error
                }
                this.#logger.warn(
                    `Stop trigger "${changed.current.provider}" failed for xpert "${xpert.id}": ${getErrorMessage(error)}`
                )
                continue
            }

            try {
                await this.publishTriggerWithProvider(provider, xpert, changed.current.trigger, requestContext)
            } catch (error) {
                let rollbackError: unknown
                try {
                    await this.publishTriggerWithProvider(provider, xpert, changed.previous.trigger, requestContext)
                } catch (innerError) {
                    rollbackError = innerError
                    this.#logger.error(
                        `changed_rollback_failed xpertId="${xpert.id}" provider="${changed.current.provider}" error="${getErrorMessage(innerError)}"`
                    )
                }

                if (strict) {
                    throw error
                }

                const rollbackStatus = rollbackError ? `rollback="${getErrorMessage(rollbackError)}"` : 'rollback="ok"'
                this.#logger.error(
                    `Publish changed trigger "${changed.current.provider}" failed for xpert "${xpert.id}": ${getErrorMessage(error)} (${rollbackStatus})`
                )
            }
        }

        for (const added of delta.added) {
            const provider = this.resolveProvider(added.provider, xpert.id, strict)
            if (!provider) {
                continue
            }

            try {
                await this.publishTriggerWithProvider(provider, xpert, added.trigger, requestContext)
            } catch (error) {
                if (strict) {
                    throw error
                }
                this.#logger.error(
                    `Publish trigger "${added.provider}" failed for xpert "${xpert.id}": ${getErrorMessage(error)}`
                )
            }
        }
    }

    private async handleTriggerPayload(xpert: IXpert, trigger: IWFNTrigger, payload: any) {
        const additionalInstructions =
            typeof trigger.config?.additionalInstructions === 'string' ? trigger.config.additionalInstructions : ''
        if (!payload) {
            this.#logger.warn(`Trigger "${trigger.from}" returned empty payload for xpert "${xpert.id}"`)
            return
        }

        if (payload.handoffMessage) {
            const message = payload.handoffMessage as HandoffMessage<AgentChatDispatchPayload>
            if (
                additionalInstructions &&
                message.type === AGENT_CHAT_DISPATCH_MESSAGE_TYPE &&
                message.payload?.request?.action === 'send'
            ) {
                const request = message.payload.request
                const input = {
                    ...request.message.input,
                    input: [request.message.input?.input, additionalInstructions].filter(Boolean).join('\n\n')
                }
                await this.handoffQueue.enqueue({
                    ...message,
                    payload: {
                        ...message.payload,
                        request: {
                            ...request,
                            message: {
                                ...request.message,
                                input
                            },
                            ...(request.state ? { state: { ...request.state, [STATE_VARIABLE_HUMAN]: input } } : {})
                        }
                    }
                })
            } else await this.handoffQueue.enqueue(message)
            return
        }

        if (!payload.state) {
            this.#logger.warn(`Trigger "${trigger.from}" payload has no state for xpert "${xpert.id}"`)
            return
        }

        const state = additionalInstructions
            ? {
                  ...payload.state,
                  [STATE_VARIABLE_HUMAN]: {
                      ...payload.state[STATE_VARIABLE_HUMAN],
                      input: [payload.state[STATE_VARIABLE_HUMAN]?.input, additionalInstructions]
                          .filter(Boolean)
                          .join('\n\n')
                  }
              }
            : payload.state
        await this.commandBus.execute(
            new XpertEnqueueTriggerDispatchCommand(xpert.id, null, state, {
                isDraft: false,
                from: trigger.from,
                executionId: payload.executionId
            })
        )
    }

    private resolveProvider(
        providerName: string,
        xpertId: string,
        strict: boolean
    ): IWorkflowTriggerStrategy<any> | null {
        try {
            return this.triggerRegistry.get(providerName)
        } catch (error) {
            if (strict) {
                throw error
            }
            this.#logger.warn(`Trigger provider "${providerName}" not found for xpert "${xpertId}", skip reconcile`)
            return null
        }
    }

    private async stopTriggerWithProvider(
        provider: IWorkflowTriggerStrategy<any>,
        xpert: IXpert,
        trigger: IWFNTrigger
    ): Promise<void> {
        await Promise.resolve(
            provider.stop({
                xpertId: xpert.id,
                scope: {
                    tenantId: xpert.tenantId,
                    organizationId: xpert.organizationId ?? null,
                    workspaceId: xpert.workspaceId
                },
                config: this.providerConfig(trigger)
            })
        )
    }

    private async publishTriggerWithProvider(
        provider: IWorkflowTriggerStrategy<any>,
        xpert: IXpert,
        trigger: IWFNTrigger,
        requestContext: RequestContextSnapshot
    ): Promise<void> {
        await Promise.resolve(
            provider.publish(
                {
                    xpertId: xpert.id,
                    scope: {
                        tenantId: xpert.tenantId,
                        organizationId: xpert.organizationId ?? null,
                        workspaceId: xpert.workspaceId,
                        userId: requestContext.user?.id,
                        assistantUserId: xpert.userId
                    },
                    additionalInstructions:
                        typeof trigger.config?.additionalInstructions === 'string'
                            ? trigger.config.additionalInstructions
                            : undefined,
                    config: this.providerConfig(trigger)
                },
                (payload) => {
                    return runWithCapturedRequestContext(requestContext, () =>
                        this.handleTriggerPayload(xpert, trigger, payload)
                    ).catch((error) => {
                        this.#logger.error(
                            `Trigger "${trigger.from}" callback failed for xpert "${xpert.id}": ${getErrorMessage(error)}`
                        )
                        throw error
                    })
                }
            )
        )
    }

    private providerConfig(trigger: IWFNTrigger) {
        // Common run instructions stay in the graph; provider schemas may reject undeclared fields.
        const { additionalInstructions, ...config } = trigger.config ?? {}
        return config
    }

    private buildTriggerSnapshotMap(graph?: TXpertGraph, providers?: Set<string> | null): Map<string, TriggerSnapshot> {
        const snapshots = new Map<string, TriggerSnapshot>()
        for (const trigger of this.listPublishedTriggers(graph, providers)) {
            const provider = trigger.from as string
            snapshots.set(provider, {
                provider,
                configHash: this.stableSerialize(trigger.config),
                trigger
            })
        }
        return snapshots
    }

    private diffTriggers(
        previousSnapshots: Map<string, TriggerSnapshot>,
        currentSnapshots: Map<string, TriggerSnapshot>
    ): TriggerDelta {
        const delta: TriggerDelta = {
            added: [],
            removed: [],
            changed: [],
            unchanged: []
        }

        for (const [provider, previous] of previousSnapshots.entries()) {
            const current = currentSnapshots.get(provider)
            if (!current) {
                delta.removed.push(previous)
                continue
            }

            if (previous.configHash === current.configHash) {
                delta.unchanged.push(current)
                continue
            }

            delta.changed.push({ previous, current })
        }

        for (const [provider, current] of currentSnapshots.entries()) {
            if (!previousSnapshots.has(provider)) {
                delta.added.push(current)
            }
        }

        return delta
    }

    private stableSerialize(value: unknown): string {
        if (value === undefined) {
            return 'undefined'
        }
        if (value === null) {
            return 'null'
        }
        if (typeof value !== 'object') {
            return JSON.stringify(value)
        }
        if (Array.isArray(value)) {
            return `[${value.map((item) => this.stableSerialize(item)).join(',')}]`
        }

        const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b))
        return `{${entries.map(([key, nested]) => `${JSON.stringify(key)}:${this.stableSerialize(nested)}`).join(',')}}`
    }

    private listPublishedTriggers(graph?: TXpertGraph, providers?: Set<string> | null): IWFNTrigger[] {
        return (
            graph?.nodes
                ?.filter((node) => node.type === 'workflow' && node.entity.type === WorkflowNodeTypeEnum.TRIGGER)
                .map((node) => node.entity as IWFNTrigger)
                .filter((node) => node.from && node.from !== 'chat')
                .filter((node) => !providers || providers.has(node.from)) ?? []
        )
    }
}
