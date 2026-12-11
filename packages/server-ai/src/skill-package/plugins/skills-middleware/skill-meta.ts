import { builtinIcon } from '../../../shared/icons/builtin-icons'
import type { TAgentMiddlewareMeta } from '@xpert-ai/contracts'
import { SKILLS_MIDDLEWARE_NAME } from '../../types'
import {
    DEFAULT_AUTO_DISCOVERY_SEARCH_LIMIT,
    MAX_AUTO_DISCOVERY_SEARCH_LIMIT,
    DEFAULT_AUTO_DISCOVERY_MAX_INSTALL_PER_RUN,
    MAX_AUTO_DISCOVERY_MAX_INSTALL_PER_RUN
} from './skill-types'

export const skillsMiddlewareMeta: TAgentMiddlewareMeta = {
    name: SKILLS_MIDDLEWARE_NAME,
    label: {
        en_US: 'Skills Middleware',
        zh_Hans: '技能中间件'
    },
    icon: {
        type: 'svg',
        value: builtinIcon('skill')
    },
    description: {
        en_US: 'A middleware that add skills to the agent. Requires the File toolset to be used together.',
        zh_Hans: '一个中间件，允许向智能体添加技能。需要配合 File 工具集一起使用。'
    },
    features: ['sandbox'],
    configSchema: {
        type: 'object',
        properties: {
            skills: {
                type: 'array',
                title: {
                    en_US: 'Default Skills',
                    zh_Hans: '默认技能'
                },
                description: {
                    en_US: 'Skills loaded by default. Users can turn them off from ChatKit runtime selection.',
                    zh_Hans: '默认加载的技能。用户可以在 ChatKit 运行时选择中取消勾选。'
                },
                default: [],
                items: {
                    type: 'string'
                },
                'x-ui': {
                    component: 'skills-select',
                    span: 2
                }
            },
            systemPrompt: {
                type: 'string',
                title: {
                    en_US: 'System Prompt',
                    zh_Hans: '系统提示'
                },
                description: {
                    en_US: 'Custom system prompt to prepend to the default todo list middleware prompt.',
                    zh_Hans: '自定义系统提示，添加到默认的待办事项中间件提示之前。'
                },
                'x-ui': {
                    component: 'textarea',
                    span: 2
                }
            },
            autoDiscovery: {
                type: 'object',
                title: {
                    en_US: 'Auto Skill Discovery',
                    zh_Hans: '自动发现技能'
                },
                description: {
                    en_US: 'Let the agent search indexed repositories and install relevant skills in the current Project, or authoring Workspace outside a Project, for future reuse.',
                    zh_Hans: '允许智能体搜索已索引的技能仓库，安装到当前项目；无项目时安装到资源工作空间，供后续复用。'
                },
                'x-ui': {
                    cols: 2,
                    span: 2
                },
                properties: {
                    enabled: {
                        type: 'boolean',
                        default: false,
                        title: {
                            en_US: 'Enable Auto Discovery',
                            zh_Hans: '启用自动发现'
                        },
                        description: {
                            en_US: 'Disabled by default to preserve existing agent behavior.',
                            zh_Hans: '默认关闭，以保持现有智能体行为不变。'
                        }
                    },
                    repositoryIds: {
                        type: 'array',
                        items: {
                            type: 'string'
                        },
                        title: {
                            en_US: 'Repository Scope',
                            zh_Hans: '仓库范围'
                        },
                        description: {
                            en_US: 'Optional repository allowlist. Leave empty to search all visible indexed repositories.',
                            zh_Hans: '可选仓库白名单。留空则搜索所有当前可见且已索引的仓库。'
                        },
                        'x-ui': {
                            component: 'remoteSelect',
                            selectUrl: '/api/skill-repository/select-options',
                            multiple: true,
                            span: 2
                        }
                    },
                    searchLimit: {
                        type: 'integer',
                        default: DEFAULT_AUTO_DISCOVERY_SEARCH_LIMIT,
                        minimum: 1,
                        maximum: MAX_AUTO_DISCOVERY_SEARCH_LIMIT,
                        title: {
                            en_US: 'Search Limit',
                            zh_Hans: '搜索数量'
                        },
                        description: {
                            en_US: 'Maximum number of skills returned by each repository search.',
                            zh_Hans: '每次技能仓库搜索最多返回的技能数量。'
                        }
                    },
                    maxInstallPerRun: {
                        type: 'integer',
                        default: DEFAULT_AUTO_DISCOVERY_MAX_INSTALL_PER_RUN,
                        minimum: 1,
                        maximum: MAX_AUTO_DISCOVERY_MAX_INSTALL_PER_RUN,
                        title: {
                            en_US: 'Install Limit',
                            zh_Hans: '安装上限'
                        },
                        description: {
                            en_US: 'Maximum number of skills the agent can install in one tool call.',
                            zh_Hans: '智能体单次工具调用最多可安装的技能数量。'
                        }
                    }
                }
            }
        }
    }
}
