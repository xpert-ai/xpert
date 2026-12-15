import { IQueryHandler, QueryHandler } from '@nestjs/cqrs'
import { MCPServerType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { McpTemplatesQuery } from '../mcp-consumer/discovery/discovery.query'
import { XpertTemplateService } from './xpert-template.service'

@QueryHandler(McpTemplatesQuery)
export class McpTemplatesHandler implements IQueryHandler<McpTemplatesQuery> {
    constructor(private readonly templates: XpertTemplateService) {}

    async execute() {
        const data = await this.templates.readMCPTemplates()
        const items = data[RequestContext.getLanguageCode()]?.templates ?? data['en-US']?.templates ?? []
        // A marketplace entry is a suggestion only. Never auto-install a command or forward its environment.
        return items.map((entry) => ({
            id: 'template:' + entry.id,
            name: entry.name,
            ...(entry.server?.type === MCPServerType.HTTP && entry.server.url
                ? { url: entry.server.url, authType: entry.server.auth?.type }
                : {})
        }))
    }
}
