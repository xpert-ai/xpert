import type { AgentMiddlewareTemplatePolicy, ConnectorOperationEffect } from '@xpert-ai/plugin-sdk'
import { z } from 'zod'

export const CONNECTOR_MIDDLEWARE_NAME = 'ConnectorMiddleware'

export const connectorOperationEffects = [
    'read',
    'write',
    'external_send'
] as const satisfies readonly ConnectorOperationEffect[]

const portableOptions = z
    .object({
        provider: z.string().min(1).max(160),
        exposeTools: z.boolean().optional(),
        allowedEffects: z.array(z.enum(connectorOperationEffects)).optional()
    })
    .strict()
const instanceOptions = portableOptions.extend({ connectorId: z.string().optional() })

function portable({ provider, exposeTools, allowedEffects }: z.output<typeof portableOptions>) {
    return {
        provider,
        ...(exposeTools === undefined ? {} : { exposeTools }),
        ...(allowedEffects === undefined ? {} : { allowedEffects })
    }
}

function retainRestrictions(imported: z.output<typeof portableOptions>, previous: z.output<typeof instanceOptions>) {
    const ceiling = previous.allowedEffects
    const allowedEffects = ceiling
        ? (imported.allowedEffects ?? connectorOperationEffects).filter((effect) => ceiling.includes(effect))
        : imported.allowedEffects
    return {
        ...portable({
            ...imported,
            allowedEffects,
            exposeTools: previous.exposeTools === false ? false : imported.exposeTools
        }),
        ...(previous.connectorId ? { connectorId: previous.connectorId } : {})
    }
}

/** An upgrade cannot grant a new provider or import a foreign instance pin. */
export function syncConnectorOptions(options: unknown, previousOptions: unknown) {
    const imported = portable(instanceOptions.parse(options))
    const previous = previousOptions == null ? null : instanceOptions.parse(previousOptions)
    return previous?.provider === imported.provider
        ? retainRestrictions(imported, previous)
        : { provider: imported.provider, exposeTools: false, allowedEffects: [] }
}

export const connectorTemplatePolicy: AgentMiddlewareTemplatePolicy = {
    kind: 'options',
    exportOptions(options) {
        return portable(instanceOptions.parse(options))
    },
    importOptions(options, previousOptions) {
        const imported = portable(portableOptions.parse(options))
        const previous = previousOptions == null ? null : instanceOptions.parse(previousOptions)
        return previous?.provider === imported.provider ? retainRestrictions(imported, previous) : imported
    }
}
