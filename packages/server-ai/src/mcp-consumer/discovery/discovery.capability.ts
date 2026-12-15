import { Injectable } from '@nestjs/common'
import { builtinIconDefinition } from '../../shared/icons/builtin-icons'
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
    readonly icon = builtinIconDefinition('apps')
    readonly supportsQuickCreation = true
    readonly availableForBlankAssistant = true
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = { en_US: 'MCP tool discovery', zh_Hans: 'MCP 工具发现' }
    readonly description = {
        en_US: 'Find and use connected workspace tools to look up information or take action in other systems.',
        zh_Hans: '需要操作外部系统时，查找并调用工作空间已接入的 MCP 工具。'
    }
    readonly guide = {
        category: 'resources' as const,
        examples: [
            {
                prompt: {
                    en_US: 'Check our issue tracker for anything blocking next week’s release.',
                    zh_Hans: '查一下工单系统里还有哪些问题会影响下周发布。'
                },
                result: {
                    en_US: 'The issue tracker returned two open blockers with links to the tickets.',
                    zh_Hans: '通过工单查询工具找到两条尚未解决的发布问题，并附上工单链接。'
                }
            }
        ],
        usageNotes: {
            en_US: 'The tool must be connected to this workspace. You may need to sign in or request access separately.',
            zh_Hans: '工作空间需先接入相应工具。使用时可能需要单独登录或申请授权。'
        }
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
