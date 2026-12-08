import { Injectable } from '@nestjs/common'
import type {
    ActionNotificationPresentation,
    ActionNotificationSource,
    HumanDecision,
    HumanDecisionResult
} from '@xpert-ai/contracts'

export interface ActionNotificationDeliveryContext {
    organizationId: string
    installationId: string
    presentation: ActionNotificationPresentation
    decision?: HumanDecision
    decisionVersion?: string
}

export interface ActionNotificationRecipient {
    tenantId: string
    userId: string
}

/** Domain adapters own visibility and live state. Notification storage grants no business authority. */
export interface ActionNotificationSourceProvider {
    readonly key: string
    resolve(
        recipient: ActionNotificationRecipient,
        source: ActionNotificationSource
    ): Promise<ActionNotificationPresentation | null>
    delivery?(
        recipient: ActionNotificationRecipient,
        source: ActionNotificationSource
    ): Promise<ActionNotificationDeliveryContext | null>
    decide?(
        recipient: ActionNotificationRecipient,
        source: ActionNotificationSource,
        input: {
            version: string
            choice: string
            commandId: string
        }
    ): Promise<HumanDecisionResult>
}

@Injectable()
export class ActionNotificationSources {
    private readonly providers = new Map<string, ActionNotificationSourceProvider>()

    register(provider: ActionNotificationSourceProvider) {
        if (this.providers.has(provider.key)) throw new Error('ACTION_NOTIFICATION_SOURCE_DUPLICATE')
        this.providers.set(provider.key, provider)
    }

    supportsDelivery(key: string) {
        return !!this.providers.get(key)?.delivery
    }

    resolve(recipient: ActionNotificationRecipient, source: ActionNotificationSource) {
        return this.providers.get(source.provider)?.resolve(recipient, source) ?? Promise.resolve(null)
    }

    delivery(recipient: ActionNotificationRecipient, source: ActionNotificationSource) {
        return this.providers.get(source.provider)?.delivery?.(recipient, source) ?? Promise.resolve(null)
    }

    decide(
        recipient: ActionNotificationRecipient,
        source: ActionNotificationSource,
        input: { version: string; choice: string; commandId: string }
    ) {
        return (
            this.providers.get(source.provider)?.decide?.(recipient, source, input) ??
            Promise.resolve({ status: 'forbidden' } as const)
        )
    }
}
