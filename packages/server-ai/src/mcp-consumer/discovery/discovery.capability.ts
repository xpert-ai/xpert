import { Injectable } from '@nestjs/common'
import { ModelFeature, type TXpertTeamDraft } from '@xpert-ai/contracts'
import {
    AssistantCapabilityProvider,
    applyAssistantMiddleware,
    hasAssistantMiddleware,
    type AssistantCapabilityApplyContext,
    type IAssistantCapabilityProvider
} from '@xpert-ai/plugin-sdk'

export const MCP_DISCOVERY = 'mcp-discovery'

@Injectable()
@AssistantCapabilityProvider(MCP_DISCOVERY)
export class McpDiscoveryCapability implements IAssistantCapabilityProvider {
    readonly key = MCP_DISCOVERY
    readonly supportsQuickCreation = true
    readonly availableForBlankAssistant = true
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = { en_US: 'MCP tool discovery', zh_Hans: 'MCP 工具发现' }
    readonly description = {
        en_US: 'Find and use authorized tools in this workspace. Ask in chat when a service needs setup or sign-in.',
        zh_Hans: '按需查找和使用当前工作空间的 MCP 工具。需要配置或授权时，在对话中提示你。'
    }
    isEnabled(draft: TXpertTeamDraft) {
        return hasAssistantMiddleware(draft, MCP_DISCOVERY)
    }
    async check() {
        return { available: true }
    }
    async apply({ draft }: AssistantCapabilityApplyContext) {
        applyAssistantMiddleware(draft, {
            provider: MCP_DISCOVERY,
            key: 'Capability_McpDiscovery',
            title: 'MCP tool discovery',
            instructions: ''
        })
    }
}
