import { AiFeatureEnum, IFeatureCreateInput } from '@xpert-ai/contracts'
import { environment, toggleFeatures } from '@xpert-ai/server-config'

const features = toggleFeatures
const COPILOT_FEATURE_GROUP_CODE = 'GROUP_COPILOT'
const XPERT_FEATURE_GROUP_CODE = 'GROUP_XPERT'

export const DEFAULT_FEATURES: Partial<IFeatureCreateInput>[] = [
    {
        name: 'Copilot',
        code: COPILOT_FEATURE_GROUP_CODE,
        description: 'Manage Copilot feature modules',
        image: 'copilot.png',
        link: '',
        isEnabled: false,
        icon: 'huge-sparkles',
        status: 'accent',
        children: [
            {
                name: 'Model Provider',
                code: AiFeatureEnum.FEATURE_COPILOT,
                description: 'Configure and use model provider features',
                link: 'settings/copilot',
                isEnabled: features.FEATURE_COPILOT,
                icon: 'huge-brain',
                status: 'info'
            },
            {
                name: 'Monitoring',
                code: AiFeatureEnum.FEATURE_COPILOT_MONITORING,
                description: 'Show Copilot usage and monitoring tabs',
                link: 'settings/copilot/overview',
                isEnabled: features.FEATURE_COPILOT_MONITORING,
                icon: 'huge-activity',
                status: 'info'
            },
            {
                name: 'Membership Plans',
                code: AiFeatureEnum.FEATURE_MEMBERSHIP_PLAN,
                description: 'Enable membership plan quotas and point-based model usage rules',
                link: 'settings/membership',
                isEnabled: features.FEATURE_MEMBERSHIP_PLAN,
                icon: 'huge-credit-card',
                status: 'info'
            },
            {
                name: 'Membership Purchase',
                code: AiFeatureEnum.FEATURE_MEMBERSHIP_PURCHASE,
                description: 'Enable membership plan and personal point purchases',
                link: 'settings/purchase',
                isEnabled: false,
                icon: 'huge-credit-card',
                status: 'info'
            },
            {
                name: 'Personal Model Access',
                code: AiFeatureEnum.FEATURE_MODEL_ACCESS_REQUEST,
                description: 'Enable personal model access requests and grants',
                link: 'settings/model-access',
                isEnabled: false,
                icon: 'huge-badge-check',
                status: 'info'
            },
            {
                name: 'Model API Gateway',
                code: AiFeatureEnum.FEATURE_MODEL_GATEWAY,
                description: 'Publish approved tenant or organization models through an OpenAI-compatible API',
                link: 'settings/model-gateway',
                isEnabled: false,
                icon: 'huge-code',
                status: 'info'
            }
        ]
    },
    {
        name: 'Xpert',
        code: XPERT_FEATURE_GROUP_CODE,
        description: 'Manage Xpert feature modules',
        image: 'xpert.png',
        link: '',
        isEnabled: false,
        icon: 'huge-sparkles',
        status: 'accent',
        children: [
            {
                name: 'Digital Expert',
                code: AiFeatureEnum.FEATURE_XPERT,
                description: 'Enable Xpert',
                link: '/xpert',
                isEnabled: features.FEATURE_XPERT,
                icon: 'huge-sparkles',
                status: 'info'
            },
            {
                name: 'Project workspace',
                code: AiFeatureEnum.FEATURE_XPERT_PROJECT,
                description: 'Enable the Xpert Project collaboration workspace',
                link: '/project',
                isEnabled: features.FEATURE_XPERT_PROJECT,
                icon: 'huge-folder-open',
                status: 'info'
            },
            {
                name: 'ClawXpert',
                code: AiFeatureEnum.FEATURE_XPERT_CLAWXPERT,
                description: 'Show the ClawXpert entry in chat sidebar',
                link: 'chat/clawxpert',
                isEnabled: true,
                icon: 'huge-user',
                status: 'info'
            },
            {
                name: 'CodeXpert',
                code: AiFeatureEnum.FEATURE_XPERT_CODEXPERT,
                description: 'Show the CodeXpert entry in main navigation',
                link: environment.codeXpertUrl,
                isEnabled: true,
                icon: 'huge-code',
                status: 'info'
            },
            {
                name: 'DeepResearch',
                code: AiFeatureEnum.FEATURE_XPERT_DEEP_RESEARCH,
                description: 'Show the DeepResearch entry in main navigation',
                link: environment.deepResearchUrl,
                isEnabled: true,
                icon: 'huge-search',
                status: 'info'
            },
            {
                name: 'Data & Ontology',
                code: AiFeatureEnum.FEATURE_XPERT_DATA_ONTOLOGY,
                description: 'Show the Data & Ontology entry in main navigation',
                link: environment.dataOntologyUrl,
                isEnabled: features.FEATURE_XPERT_DATA_ONTOLOGY,
                icon: 'huge-network',
                status: 'info'
            },
            {
                name: 'Agent Marketplace',
                code: AiFeatureEnum.FEATURE_XPERT_MARKETPLACE,
                description: 'Show the agent marketplace and access approval entry points',
                link: 'explore?tab=agent-square',
                isEnabled: features.FEATURE_XPERT_MARKETPLACE === true,
                icon: 'huge-bot',
                status: 'info'
            }
        ]
    }
]
