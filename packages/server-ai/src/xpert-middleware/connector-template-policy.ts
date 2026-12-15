import type { AgentMiddlewareTemplatePolicy } from '@xpert-ai/plugin-sdk'
import { z } from 'zod'

export const CONNECTOR_MIDDLEWARE_NAME = 'ConnectorMiddleware'

const portableOptions = z.object({ provider: z.string().min(1).max(160), exposeTools: z.boolean().optional() }).strict()
const instanceOptions = portableOptions.extend({ connectorId: z.string().optional() })

function portable({ provider, exposeTools }: z.output<typeof portableOptions>) {
    return exposeTools === undefined ? { provider } : { provider, exposeTools }
}

export const connectorTemplatePolicy: AgentMiddlewareTemplatePolicy = {
    kind: 'options',
    exportOptions(options) {
        return portable(instanceOptions.parse(options))
    },
    importOptions(options, previousOptions) {
        const imported = portable(portableOptions.parse(options))
        const previous = instanceOptions.safeParse(previousOptions)
        return previous.success && previous.data.provider === imported.provider && previous.data.connectorId
            ? { ...imported, connectorId: previous.data.connectorId }
            : imported
    }
}
