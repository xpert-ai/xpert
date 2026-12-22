import {
    IWFNMiddleware,
    ModelFeature,
    TXpertTeamDraft,
    TXpertTeamNode,
    WorkflowNodeTypeEnum
} from '@xpert-ai/contracts'
import { BadRequestException, Injectable } from '@nestjs/common'
import { builtinIconDefinition } from '../../shared/icons/builtin-icons'
import { OnEvent } from '@nestjs/event-emitter'
import {
    AssistantCapabilityProvider,
    AssistantCapabilityApplyContext,
    AssistantCapabilityContext,
    IAssistantCapabilityProvider,
    applyAssistantMiddleware,
    hasAssistantMiddleware
} from '@xpert-ai/plugin-sdk'
import { t } from 'i18next'
import { SandboxService } from '../../sandbox/sandbox.service'
import { REQUEST_USER_INPUT_MIDDLEWARE_NAME } from '../../shared/agent/user-input'
import { EventNameXpertValidate, type XpertDraftValidateEvent } from '../../xpert/shared/index'

@Injectable()
@AssistantCapabilityProvider('request-user-input')
export class RequestUserInputCapabilityProvider implements IAssistantCapabilityProvider {
    readonly key = 'request-user-input'
    readonly icon = builtinIconDefinition('question')
    readonly supportsQuickCreation = true
    readonly availableForBlankAssistant = true
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = { en_US: 'Ask for user input', zh_Hans: '向用户提问' }
    readonly description = {
        en_US: 'Pause to ask for missing information and wait for your reply before continuing.',
        zh_Hans: '缺少关键信息时，先停下来问你，等你回答再继续。'
    }
    readonly guide = {
        category: 'conversation' as const,
        examples: [
            {
                prompt: {
                    en_US: 'Draft an announcement for our new release.',
                    zh_Hans: '帮我起草一份新版本上线通知。'
                },
                result: {
                    en_US: 'The assistant asks “Is this for colleagues or customers?” and waits for your choice before drafting.',
                    zh_Hans: '助理先问「通知发给内部同事，还是所有客户？」等你选好受众再起草正文。'
                }
            }
        ],
        usageNotes: {
            en_US: 'The primary assistant can ask during a task. When it does, the task waits for your reply.',
            zh_Hans: '执行过程中，主助理可以就需要你决定的事项提问。任务会等待你的答复。'
        }
    }
    isEnabled(draft: TXpertTeamDraft) {
        return hasAssistantMiddleware(draft, REQUEST_USER_INPUT_MIDDLEWARE_NAME)
    }
    async check({ draft }: AssistantCapabilityContext) {
        const options = primaryAgent(draft).entity.options
        const available = !options?.hidden && !options?.structuredOutputMethod
        return { available, reason: available ? undefined : t('server-ai:UserInput.UnsupportedAgent') }
    }
    async apply(context: AssistantCapabilityApplyContext) {
        const availability = await this.check(context)
        if (!availability.available) throw new BadRequestException(availability.reason)
        const { draft } = context
        applyAssistantMiddleware(draft, {
            provider: REQUEST_USER_INPUT_MIDDLEWARE_NAME,
            key: 'Capability_RequestUserInput',
            title: 'Ask for user input',
            instructions: ''
        })
    }

    @OnEvent(EventNameXpertValidate, { suppressErrors: false })
    validateDraft({ draft }: XpertDraftValidateEvent) {
        const middlewareKeys = new Set(
            draft.nodes
                .filter(
                    (node) =>
                        node.type === 'workflow' &&
                        node.entity.type === WorkflowNodeTypeEnum.MIDDLEWARE &&
                        (node.entity as IWFNMiddleware).provider === REQUEST_USER_INPUT_MIDDLEWARE_NAME
                )
                .map(({ key }) => key)
        )
        for (const connection of draft.connections) {
            if (connection.type !== 'workflow' || !middlewareKeys.has(connection.to.split('/')[0])) continue
            const node = draft.nodes.find((node) => node.type === 'agent' && node.key === connection.from)
            if (
                node?.type !== 'agent' ||
                node.key !== draft.team.agent?.key ||
                node.entity.options?.hidden ||
                node.entity.options?.structuredOutputMethod
            ) {
                throw new BadRequestException(t('server-ai:UserInput.UnsupportedAgent'))
            }
        }
        return []
    }
}

@Injectable()
@AssistantCapabilityProvider('desktop-shell')
export class DesktopShellCapabilityProvider implements IAssistantCapabilityProvider {
    readonly key = 'desktop-shell'
    readonly icon = builtinIconDefinition('sandbox')
    readonly supportedClients = ['desktop'] as const
    readonly clientRequirements = ['desktop-shell'] as const
    readonly supportsQuickCreation = true
    readonly availableForBlankAssistant = true
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = { en_US: 'Local command line', zh_Hans: '本机命令行' }
    readonly description = {
        en_US: 'Run commands in Bosi on this computer to work with local projects.',
        zh_Hans: '在运行 Bosi 的这台电脑上执行命令，处理本地项目。'
    }
    readonly guide = {
        category: 'development' as const,
        examples: [
            {
                prompt: {
                    en_US: 'Run the unit tests in my local project and tell me which ones failed.',
                    zh_Hans: '在这台电脑的项目目录运行单元测试，告诉我哪些没通过。'
                },
                result: {
                    en_US: '86 tests passed and one failed. The rounded order total differs by 0.01.',
                    zh_Hans: '86 项通过，1 项失败。订单金额的舍入结果与预期相差 0.01 元。'
                }
            }
        ],
        usageNotes: {
            en_US: 'Commands can change local files. Each operation follows your local approval settings.',
            zh_Hans: '命令可能修改本机文件。每次操作仍受本机授权设置约束。'
        },
        relatedCapabilities: [
            {
                key: 'sandbox-tools',
                hint: {
                    en_US: 'Prefer to process uploaded files in isolation?',
                    zh_Hans: '只想在隔离环境里处理上传的文件？'
                }
            }
        ]
    }
    isEnabled(draft: TXpertTeamDraft) {
        return hasMiddleware(draft, 'DesktopShell')
    }
    async check() {
        return { available: true }
    }
    async apply({ draft }: AssistantCapabilityApplyContext) {
        addMiddleware(draft, 'DesktopShell', { desktop_shell: true })
        appendPrompt(
            draft,
            'For local commands, call desktop_shell directly; Bosi connects on demand and requests approval according to local policy. If denied or unavailable, stop; never bypass approval or substitute the cloud sandbox. Omit cwd if unknown. Do not inspect credentials or unrelated private files.'
        )
    }
}

@Injectable()
@AssistantCapabilityProvider('desktop-computer-use')
export class DesktopComputerCapabilityProvider implements IAssistantCapabilityProvider {
    readonly key = 'desktop-computer-use'
    readonly icon = builtinIconDefinition('browser')
    readonly supportedClients = ['desktop'] as const
    readonly clientRequirements = ['desktop-window-control'] as const
    readonly supportsQuickCreation = true
    readonly availableForBlankAssistant = true
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL, ModelFeature.VISION]
    readonly label = { en_US: 'Local window control', zh_Hans: '本机窗口操作' }
    readonly description = {
        en_US: 'Interact with a window you select for this task in Bosi for macOS.',
        zh_Hans: '在 macOS 版 Bosi 中操作你为本次任务选定的窗口。'
    }
    readonly guide = {
        category: 'development' as const,
        examples: [
            {
                prompt: {
                    en_US: 'Check my selected calendar window for openings on Friday afternoon.',
                    zh_Hans: '在我选中的日历窗口里，看看周五下午有哪些空档。'
                },
                result: {
                    en_US: 'Friday is open from 2 to 3 pm and 4 to 5 pm.',
                    zh_Hans: '周五下午有两段空档，分别是两点到三点和四点到五点。'
                }
            }
        ],
        usageNotes: {
            en_US: 'Select and authorize a window on your Mac. Enabling this capability does not grant access to every window.',
            zh_Hans: '需要在 Mac 上选择并授权窗口。开启这项能力不会授予所有窗口的访问权。'
        }
    }
    isEnabled(draft: TXpertTeamDraft) {
        return hasMiddleware(draft, 'DesktopComputerUse')
    }
    async check() {
        return { available: true }
    }
    async apply({ draft }: AssistantCapabilityApplyContext) {
        addMiddleware(draft, 'DesktopComputerUse', { desktop_window_control: true })
    }
}

@Injectable()
@AssistantCapabilityProvider('sandbox-tools')
export class SandboxToolsCapabilityProvider implements IAssistantCapabilityProvider {
    readonly key = 'sandbox-tools'
    readonly icon = builtinIconDefinition('service')
    readonly supportsQuickCreation = true
    readonly availableForBlankAssistant = true
    readonly requiredModelFeatures = [ModelFeature.TOOL_CALL]
    readonly label = { en_US: 'Server sandbox', zh_Hans: '服务端沙箱' }
    readonly description = {
        en_US: 'Run commands and process uploaded files in an isolated server environment.',
        zh_Hans: '在独立的服务器环境里运行命令、处理上传的文件。'
    }
    readonly guide = {
        category: 'development' as const,
        examples: [
            {
                prompt: {
                    en_US: 'Merge the three uploaded order files and remove duplicate order numbers.',
                    zh_Hans: '把上传的三份订单表按订单号去重，整理成一份新表。'
                },
                result: {
                    en_US: 'Of 1,200 rows, 1,158 unique orders were saved to merged-orders.csv.',
                    zh_Hans: '三份表共 1,200 行，去重后保留 1,158 行，生成「合并订单.csv」。'
                }
            }
        ],
        usageNotes: {
            en_US: 'The platform needs a configured sandbox. To work with files from your computer, upload them first.',
            zh_Hans: '平台需要配置沙箱。沙箱与本机隔离，要处理电脑里的文件，请先上传。'
        },
        relatedCapabilities: [
            {
                key: 'desktop-shell',
                hint: {
                    en_US: 'Need to run a command directly on your computer?',
                    zh_Hans: '需要直接在自己的电脑上执行命令？'
                }
            }
        ]
    }
    isEnabled(draft: TXpertTeamDraft) {
        return hasMiddleware(draft, 'SandboxShell') && hasMiddleware(draft, 'SandboxFile')
    }
    constructor(private readonly sandbox: SandboxService) {}
    // Template installation requires a server sandbox even when local shell is the platform default.
    private async serverProvider({ draft, sandboxProviders }: AssistantCapabilityContext) {
        const providers = await this.sandbox.listProviders()
        const desired = draft.team.features?.sandbox?.provider
        return providers.find(
            ({ type }) =>
                type !== 'local-shell-sandbox' &&
                (!desired || type === desired) &&
                (!sandboxProviders || sandboxProviders.some((item) => item.type === type))
        )?.type
    }
    async check(context: AssistantCapabilityContext) {
        const available = !!(await this.serverProvider(context))
        return { available, reason: available ? undefined : t('server-ai:Error.AssistantSandboxUnavailable') }
    }
    async apply(context: AssistantCapabilityApplyContext) {
        const provider = await this.serverProvider(context)
        if (!provider) throw new BadRequestException(t('server-ai:Error.AssistantSandboxUnavailable'))
        const { draft } = context
        draft.team.features = {
            ...draft.team.features,
            sandbox: { ...draft.team.features?.sandbox, enabled: true, provider }
        }
        for (const name of ['SandboxShell', 'SandboxFile'])
            applyAssistantMiddleware(draft, {
                provider: name,
                key: `Capability_${name}`,
                title: name,
                instructions: ''
            })
        appendPrompt(
            draft,
            "Sandbox commands and files run on the server, not the user's computer. On a clear DNS or network error, explain that external access may be unavailable and stop repeating requests to that destination."
        )
    }
}

function primaryAgent(draft: TXpertTeamDraft) {
    const node = draft.nodes.find((node) => node.type === 'agent' && node.key === draft.team.agent?.key)
    if (node?.type !== 'agent') throw new BadRequestException(t('server-ai:Error.TemplateCapabilityDraftInvalid'))
    return node
}

function addMiddleware(draft: TXpertTeamDraft, provider: string, tools?: { [key: string]: boolean }) {
    const agent = primaryAgent(draft)
    if (
        draft.nodes
            .filter(isMiddleware)
            .some(
                (node) =>
                    node.entity.provider === provider &&
                    draft.connections.some((edge) => edge.from === agent.key && edge.to === node.key)
            )
    )
        return
    const key = `Capability_${provider}`
    const entity: IWFNMiddleware = {
        id: key,
        key,
        type: WorkflowNodeTypeEnum.MIDDLEWARE,
        title: provider,
        provider,
        required: true,
        options: {},
        ...(tools ? { tools } : {})
    }
    draft.nodes.push({ type: 'workflow', key, position: { x: 620, y: 160 * (draft.nodes.length - 1) }, entity })
    draft.connections.push({ key: `${agent.key}/${key}`, type: 'workflow', from: agent.key, to: key, required: true })
    agent.entity.options = {
        ...agent.entity.options,
        parallelToolCalls: false,
        middlewares: {
            ...agent.entity.options?.middlewares,
            order: [...(agent.entity.options?.middlewares?.order ?? []), key]
        }
    }
}

function appendPrompt(draft: TXpertTeamDraft, instruction: string) {
    const agent = primaryAgent(draft)
    if (!agent.entity.prompt?.includes(instruction))
        agent.entity.prompt = [agent.entity.prompt, instruction].filter(Boolean).join('\n\n')
}

function isMiddleware(node: TXpertTeamNode): node is TXpertTeamNode<'workflow'> & { entity: IWFNMiddleware } {
    return node.type === 'workflow' && node.entity.type === WorkflowNodeTypeEnum.MIDDLEWARE
}

function hasMiddleware(draft: TXpertTeamDraft, provider: string) {
    return draft.nodes
        .filter(isMiddleware)
        .some(
            (node) =>
                node.entity.provider === provider &&
                draft.connections.some(
                    (edge) => edge.type === 'workflow' && edge.from === draft.team.agent?.key && edge.to === node.key
                )
        )
}
