import { isMiddlewareToolEnabled, IWFNMiddleware, TXpertTeamNode, WorkflowNodeTypeEnum } from '@xpert-ai/contracts'
import { CONNECTOR_MIDDLEWARE_NAME, syncConnectorOptions } from '../../xpert-middleware/connector-template-policy'

function connectorNode(node: TXpertTeamNode): IWFNMiddleware | undefined {
    if (node.type !== 'workflow' || node.entity.type !== WorkflowNodeTypeEnum.MIDDLEWARE) return
    const middleware = node.entity as IWFNMiddleware
    return middleware.provider === CONNECTOR_MIDDLEWARE_NAME ? middleware : undefined
}

/** The node key and connector provider together identify an existing grant. */
export function preserveConnectorBindings(incoming: TXpertTeamNode[], installed: TXpertTeamNode[]) {
    const previous = new Map(installed.map((node) => [node.key, connectorNode(node)]))
    for (const node of incoming) {
        const next = connectorNode(node)
        if (!next) continue
        const prior = previous.get(node.key)
        next.options = syncConnectorOptions(next.options, prior?.options)
        if (!prior || prior.options?.provider !== next.options.provider) continue
        if (!prior.required && next.required) next.required = false
        for (const [name, config] of Object.entries(prior.tools ?? {})) {
            if (!isMiddlewareToolEnabled(config)) next.tools = { ...next.tools, [name]: config }
        }
    }
}
