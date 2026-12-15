import { builtinIcon } from '../../shared/icons/builtin-icons'
import { IToolTag, ToolTagEnum } from '@xpert-ai/contracts'

const ICONS = {
    [ToolTagEnum.SEARCH]: builtinIcon('search', 16),
    [ToolTagEnum.IMAGE]: builtinIcon('image', 16),
    [ToolTagEnum.VIDEOS]: builtinIcon('video', 16),
    [ToolTagEnum.WEATHER]: builtinIcon('weather', 16),
    [ToolTagEnum.FINANCE]: builtinIcon('finance', 16),
    [ToolTagEnum.DESIGN]: builtinIcon('design', 16),
    [ToolTagEnum.TRAVEL]: builtinIcon('travel', 16),
    [ToolTagEnum.SOCIAL]: builtinIcon('social', 16),
    [ToolTagEnum.NEWS]: builtinIcon('news', 16),
    [ToolTagEnum.MEDICAL]: builtinIcon('medical', 16),
    [ToolTagEnum.PRODUCTIVITY]: builtinIcon('productivity', 16),
    [ToolTagEnum.EDUCATION]: builtinIcon('education', 16),
    [ToolTagEnum.BUSINESS]: builtinIcon('business', 16),
    [ToolTagEnum.ENTERTAINMENT]: builtinIcon('entertainment', 16),
    [ToolTagEnum.UTILITIES]: builtinIcon('utilities', 16),
    [ToolTagEnum.ANALYSIS]: builtinIcon('analysis', 16),
    [ToolTagEnum.SANDBOX]: builtinIcon('sandbox', 16),
    [ToolTagEnum.PROJECT]: builtinIcon('project', 16),
    [ToolTagEnum.AGENT]: builtinIcon('agent', 16),
    [ToolTagEnum.OTHER]: builtinIcon('other', 16)
}

export const DEFAULT_TOOL_TAG_MAP: { [key in ToolTagEnum]: IToolTag } = {
    [ToolTagEnum.SEARCH]: {
        name: 'search',
        label: { en_US: 'Search', zh_Hans: '搜索' },
        icon: ICONS[ToolTagEnum.SEARCH]
    },
    [ToolTagEnum.IMAGE]: { name: 'image', label: { en_US: 'Image', zh_Hans: '图片' }, icon: ICONS[ToolTagEnum.IMAGE] },
    [ToolTagEnum.VIDEOS]: {
        name: 'videos',
        label: { en_US: 'Videos', zh_Hans: '视频' },
        icon: ICONS[ToolTagEnum.VIDEOS]
    },
    [ToolTagEnum.WEATHER]: {
        name: 'weather',
        label: { en_US: 'Weather', zh_Hans: '天气' },
        icon: ICONS[ToolTagEnum.WEATHER]
    },
    [ToolTagEnum.FINANCE]: {
        name: 'finance',
        label: { en_US: 'Finance', zh_Hans: '金融' },
        icon: ICONS[ToolTagEnum.FINANCE]
    },
    [ToolTagEnum.DESIGN]: {
        name: 'design',
        label: { en_US: 'Design', zh_Hans: '设计' },
        icon: ICONS[ToolTagEnum.DESIGN]
    },
    [ToolTagEnum.TRAVEL]: {
        name: 'travel',
        label: { en_US: 'Travel', zh_Hans: '旅行' },
        icon: ICONS[ToolTagEnum.TRAVEL]
    },
    [ToolTagEnum.SOCIAL]: {
        name: 'social',
        label: { en_US: 'Social', zh_Hans: '社交' },
        icon: ICONS[ToolTagEnum.SOCIAL]
    },
    [ToolTagEnum.NEWS]: { name: 'news', label: { en_US: 'News', zh_Hans: '新闻' }, icon: ICONS[ToolTagEnum.NEWS] },
    [ToolTagEnum.MEDICAL]: {
        name: 'medical',
        label: { en_US: 'Medical', zh_Hans: '医疗' },
        icon: ICONS[ToolTagEnum.MEDICAL]
    },
    [ToolTagEnum.PRODUCTIVITY]: {
        name: 'productivity',
        label: { en_US: 'Productivity', zh_Hans: '生产力' },
        icon: ICONS[ToolTagEnum.PRODUCTIVITY]
    },
    [ToolTagEnum.EDUCATION]: {
        name: 'education',
        label: { en_US: 'Education', zh_Hans: '教育' },
        icon: ICONS[ToolTagEnum.EDUCATION]
    },
    [ToolTagEnum.BUSINESS]: {
        name: 'business',
        label: { en_US: 'Business', zh_Hans: '商业' },
        icon: ICONS[ToolTagEnum.BUSINESS]
    },
    [ToolTagEnum.ENTERTAINMENT]: {
        name: 'entertainment',
        label: { en_US: 'Entertainment', zh_Hans: '娱乐' },
        icon: ICONS[ToolTagEnum.ENTERTAINMENT]
    },
    [ToolTagEnum.UTILITIES]: {
        name: 'utilities',
        label: { en_US: 'Utilities', zh_Hans: '工具' },
        icon: ICONS[ToolTagEnum.UTILITIES]
    },
    [ToolTagEnum.ANALYSIS]: {
        name: 'analysis',
        label: { en_US: 'Data Analysis', zh_Hans: '数据分析' },
        icon: ICONS[ToolTagEnum.ANALYSIS],
        description: {
            en_US: 'Enterprise-level multidimensional data management and analysis based on a seamlessly integrated data analysis platform.',
            zh_Hans: '基于无缝集成的数据分析平台进行企业级多维数据管理与分析'
        }
    },
    [ToolTagEnum.SANDBOX]: {
        name: 'sandbox',
        label: { en_US: 'Sandbox', zh_Hans: '沙盒' },
        icon: ICONS[ToolTagEnum.SANDBOX],
        description: {
            en_US: 'Running in an isolated, controlled virtual environment to ensure security, prevent unintended impacts on external systems or data, while allowing the agent to perform tasks such as code execution, file analysis, and more.',
            zh_Hans:
                '在隔离的、可控的虚拟环境中运行的，以确保安全性，防止对外部系统或数据的意外影响，同时允许智能体执行任务，如代码运行、文件分析等。'
        }
    },
    [ToolTagEnum.PROJECT]: {
        name: ToolTagEnum.PROJECT,
        label: { en_US: 'Project', zh_Hans: '项目' },
        icon: ICONS[ToolTagEnum.PROJECT],
        description: {
            en_US: 'A toolset operating within a digital expert project team, where the virtual environment is isolated and managed on a per-project basis to ensure security.',
            zh_Hans: '以数字专家项目组为运行空间的工具集，所操作的虚拟环境以项目为单位进行隔离和管理，确保安全性。'
        }
    },
    [ToolTagEnum.AGENT]: {
        name: 'agent',
        label: { en_US: 'Agent', zh_Hans: '智能体' },
        icon: ICONS[ToolTagEnum.AGENT],
        description: {
            en_US: `Embedded with an AI Agent within the tool, leveraging the Agent's reasoning, decision-making, or autonomous execution capabilities to accomplish specific tasks.`,
            zh_Hans: `在工具内部嵌入了智能体（Agent），利用智能体的推理、决策或自主执行能力来完成特定任务的辅助功能。`
        }
    },
    [ToolTagEnum.OTHER]: { name: 'other', label: { en_US: 'Other', zh_Hans: '其他' }, icon: ICONS[ToolTagEnum.OTHER] }
}

export const defaultToolTags: IToolTag[] = Object.values(DEFAULT_TOOL_TAG_MAP)
export const defaultToolTagsNameList: string[] = defaultToolTags.map((label) => label.name)
