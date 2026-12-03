import { AgentMiddlewareTemplatePolicy } from '@xpert-ai/plugin-sdk'
import { z } from 'zod'

const portableOptions = z.object({ provider: z.string().min(1).max(160) }).strict()
const instanceOptions = portableOptions.extend({ connectorId: z.string().optional() })

export const connectorTemplatePolicy: AgentMiddlewareTemplatePolicy = {
    kind: 'options',
    exportOptions(options) {
        const { provider } = instanceOptions.parse(options)
        return { provider }
    },
    importOptions(options, previousOptions) {
        const imported = portableOptions.parse(options)
        const previous = instanceOptions.safeParse(previousOptions)
        return previous.success && previous.data.provider === imported.provider && previous.data.connectorId
            ? { ...imported, connectorId: previous.data.connectorId }
            : imported
    }
}
