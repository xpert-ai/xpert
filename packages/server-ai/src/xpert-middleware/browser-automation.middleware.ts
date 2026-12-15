import { builtinIcon } from '../shared/icons/builtin-icons'
import { dispatchCustomEvent } from '@langchain/core/callbacks/dispatch'
import { BaseMessage, HumanMessage, ToolMessage, isToolMessage } from '@langchain/core/messages'
import type { ToolCall } from '@langchain/core/messages/tool'
import { tool } from '@langchain/core/tools'
import { interopParse } from '@langchain/core/utils/types'
import { interrupt } from '@langchain/langgraph'
import { Injectable } from '@nestjs/common'
import type { ClientToolMessageInput } from '@xpert-ai/chatkit-types'
import {
    ChatMessageEventTypeEnum,
    ChatMessageStepCategory,
    TAgentMiddlewareMeta,
    getToolCallIdFromConfig
} from '@xpert-ai/contracts'
import { AgentMiddleware, AgentMiddlewareStrategy, IAgentMiddlewareContext } from '@xpert-ai/plugin-sdk'
import { randomUUID } from 'node:crypto'
import { ClientToolMiddleware, ClientToolMiddlewareConfig } from './client-tool.middleware'
import type { HITLRequest, HITLResponse } from './human-in-the-loop.middleware'
import {
    ClientToolDefinition,
    configSchema,
    CLIENT_TOOLS,
    HostPageViewportSize,
    HostPageScrollOffset,
    HostPageScreenshotAttachment,
    HOST_PAGE_SCREENSHOT_TOOL_NAME,
    HostPageWaitInput,
    BROWSER_AUTOMATION_MIDDLEWARE_NAME,
    HOST_PAGE_WAIT_TOOL_NAME,
    HOST_PAGE_TOOL_DISPLAY_MESSAGES,
    hostPageWaitToolSchema,
    BrowserAutomationMiddlewareConfig
} from './browser-automation.tools'
import {
    readRecord,
    parseClientToolMessageContent,
    readStringProperty,
    readFiniteNumber,
    readScreenshotMimeType,
    parseToolMessageContent,
    findReadyToolCallSet
} from './browser-automation.observations'
import {
    compactBrowserAutomationToolMessage,
    bindLatestV2NavigationPageState,
    validateV2BrowserAction
} from './browser-automation.snapshot'
export {
    BROWSER_AUTOMATION_MIDDLEWARE_NAME,
    HOST_PAGE_WAIT_TOOL_NAME,
    BrowserAutomationMiddlewareConfig,
    BROWSER_AUTOMATION_CLIENT_TOOLS,
    HOST_PAGE_AUTOMATION_CLIENT_TOOL_NAMES,
    BROWSER_AUTOMATION_TOOL_NAMES
} from './browser-automation.tools'

function createClientTools(options?: unknown): ClientToolDefinition[] {
    const allowNavigation = options && typeof options === 'object' ? Reflect.get(options, 'allowNavigation') : undefined
    const config = interopParse(configSchema, {
        ...(typeof allowNavigation === 'boolean' ? { allowNavigation } : {})
    })
    return CLIENT_TOOLS.filter((clientTool) => config.allowNavigation || clientTool.name !== 'host_page_navigate')
}

function wait(durationMs: number): Promise<void> {
    return new Promise((resolve) => {
        setTimeout(resolve, durationMs)
    })
}

function getToolCallId(config: unknown): string {
    const toolCallId = getToolCallIdFromConfig(config)
    return typeof toolCallId === 'string' && toolCallId.length > 0 ? toolCallId : randomUUID()
}

function formatSeconds(seconds: number): string {
    return Number.isInteger(seconds) ? String(seconds) : String(Number(seconds.toFixed(3)))
}

function createApprovalRejectedToolMessage(toolCall: ToolCall, message?: string): ToolMessage {
    if (!toolCall.id) {
        throw new Error('Invalid browser approval request: tool call id is required.')
    }
    return new ToolMessage({
        content: JSON.stringify({
            ok: false,
            code: 'approval_rejected',
            message: message ?? 'User rejected the browser action.',
            dispatched: false,
            outcome: 'rejected_before_execution'
        }),
        name: toolCall.name,
        tool_call_id: toolCall.id,
        status: 'error'
    })
}

function readApprovalRisks(value: unknown): string[] {
    if (!Array.isArray(value)) {
        return []
    }
    return value.filter((risk): risk is string => typeof risk === 'string' && risk.length > 0)
}

function redactApprovalArgs(args: ToolCall['args'], risks: string[]): Record<string, unknown> {
    const record = readRecord(args) ?? {}
    const redactValue = risks.includes('password_input') || risks.includes('file_input')
    return {
        ...record,
        ...(redactValue && 'value' in record ? { value: '[REDACTED]' } : {}),
        ...(redactValue && 'values' in record ? { values: '[REDACTED]' } : {}),
        ...(redactValue && 'message' in record ? { message: '[REDACTED]' } : {}),
        ...(redactValue && 'expectation' in record ? { expectation: '[REDACTED]' } : {})
    }
}

function attachBrowserApprovalMetadata(
    message: ClientToolMessageInput | ToolMessage,
    toolCall: ToolCall,
    approvalId: string,
    risks: string[]
): ToolMessage {
    const content =
        typeof message.content === 'string'
            ? message.content
            : message.content == null
              ? ''
              : JSON.stringify(message.content)
    return new ToolMessage({
        content,
        name: message.name ?? toolCall.name,
        tool_call_id: message.tool_call_id ?? toolCall.id ?? '',
        status: message.status,
        artifact: message.artifact,
        ...(message instanceof ToolMessage
            ? {
                  additional_kwargs: message.additional_kwargs,
                  response_metadata: message.response_metadata,
                  id: message.id,
                  metadata: {
                      ...message.metadata,
                      browserApprovalId: approvalId,
                      browserApprovalRisks: risks
                  }
              }
            : {
                  metadata: {
                      browserApprovalId: approvalId,
                      browserApprovalRisks: risks
                  }
              })
    })
}

async function resolveBrowserApproval(
    message: ClientToolMessageInput | ToolMessage,
    toolCall: ToolCall,
    executeClientTool: (toolCall: ToolCall) => Promise<ClientToolMessageInput | ToolMessage>
): Promise<ClientToolMessageInput | ToolMessage> {
    const payload = parseClientToolMessageContent(message)
    if (readStringProperty(payload ?? {}, 'code') !== 'approval_required') {
        return message
    }

    const actionToken = readStringProperty(payload ?? {}, 'actionToken')
    if (!actionToken) {
        throw new Error('Invalid browser approval response: actionToken is required.')
    }
    const risks = readApprovalRisks(payload?.risks)
    const approvalId = randomUUID()
    const riskDescription = risks.length ? `: ${risks.join(', ')}.` : '.'
    const hitlRequest: HITLRequest = {
        actionRequests: [
            {
                name: toolCall.name,
                args: redactApprovalArgs(toolCall.args, risks),
                description: `Browser action requires approval${riskDescription}`
            }
        ],
        reviewConfigs: [
            {
                actionName: toolCall.name,
                allowedDecisions: ['approve', 'reject']
            }
        ]
    }
    const hitlResponse = (await interrupt(hitlRequest)) as HITLResponse
    if (!Array.isArray(hitlResponse?.decisions) || hitlResponse.decisions.length !== 1) {
        throw new Error('Invalid browser approval response: exactly one decision is required.')
    }
    const decision = hitlResponse.decisions[0]
    if (decision?.type === 'reject') {
        return createApprovalRejectedToolMessage(toolCall, decision.message)
    }
    if (decision?.type !== 'approve') {
        throw new Error(`Unsupported browser approval decision: ${decision?.type ?? 'missing'}.`)
    }

    return attachBrowserApprovalMetadata(
        await executeClientTool({
            ...toolCall,
            args: {
                ...(readRecord(toolCall.args) ?? {}),
                actionToken
            }
        }),
        toolCall,
        approvalId,
        risks
    )
}

function readViewportSize(value: unknown): HostPageViewportSize | undefined {
    const record = readRecord(value)
    if (!record) {
        return undefined
    }

    const width = readFiniteNumber(record.width)
    const height = readFiniteNumber(record.height)
    return width !== null && height !== null ? { width, height } : undefined
}

function readScrollOffset(value: unknown): HostPageScrollOffset | undefined {
    const record = readRecord(value)
    if (!record) {
        return undefined
    }

    const x = readFiniteNumber(record.x)
    const y = readFiniteNumber(record.y)
    return x !== null && y !== null ? { x, y } : undefined
}

function readScreenshotPayload(value: unknown): Omit<HostPageScreenshotAttachment, 'toolCallId'> | null {
    const record = readRecord(value)
    if (!record || record.ok === false) {
        return null
    }

    const payload = readRecord(record.result) ?? record
    const mimeType = readScreenshotMimeType(payload.mimeType)
    const rawData = typeof payload.data === 'string' ? payload.data.trim() : ''
    if (!mimeType || !rawData) {
        return null
    }

    const dataUrl = rawData.startsWith('data:') ? rawData : `data:${mimeType};base64,${rawData}`

    return {
        mimeType,
        dataUrl,
        dataLength: rawData.length,
        viewport: readViewportSize(payload.viewport),
        imageSize: readViewportSize(payload.imageSize),
        devicePixelRatio: readFiniteNumber(payload.devicePixelRatio) ?? undefined,
        scroll: readScrollOffset(payload.scroll),
        coordinateSpace: payload.coordinateSpace === 'viewport-css-px' ? 'viewport-css-px' : undefined
    }
}

function getScreenshotAttachment(toolCallId: string, toolMessage: ToolMessage): HostPageScreenshotAttachment | null {
    const artifactPayload = readScreenshotPayload(toolMessage.artifact)
    const contentPayload = artifactPayload ?? readScreenshotPayload(parseToolMessageContent(toolMessage.content))
    if (!contentPayload) {
        return null
    }

    return {
        toolCallId,
        ...contentPayload
    }
}

function formatSize(size: HostPageViewportSize | undefined): string {
    return size ? `${size.width}x${size.height}` : 'unknown'
}

function buildScreenshotToolMessageContent(attachment: HostPageScreenshotAttachment): string {
    return `Captured host page screenshot (${attachment.mimeType}, image ${formatSize(attachment.imageSize)}, viewport ${formatSize(attachment.viewport)}, ${attachment.dataLength} base64 characters). The screenshot is attached as image content in the next model step.`
}

function buildScreenshotAttachmentText(attachments: HostPageScreenshotAttachment[]): string {
    const ids = attachments.map((attachment) => attachment.toolCallId).join(', ')
    const coordinateHints = attachments
        .filter((attachment) => attachment.viewport && attachment.imageSize)
        .map(
            (attachment) =>
                `${attachment.toolCallId}: image ${formatSize(attachment.imageSize)}, viewport ${formatSize(attachment.viewport)}`
        )
        .join('; ')
    const mapping =
        coordinateHints.length > 0
            ? ` Coordinate mapping for host_page_pointer: cssX = imageX / imageWidth * viewportWidth, cssY = imageY / imageHeight * viewportHeight. Metadata: ${coordinateHints}.`
            : ' Use viewport CSS pixel coordinates for host_page_pointer; these coordinates are relative to the page viewport, not the OS screen or browser chrome.'
    return `The host page screenshot result from \`${HOST_PAGE_SCREENSHOT_TOOL_NAME}\` is attached below as image content. Use the visual content to continue browser automation. For SAP/Fiori/iframe pages, if one DOM/ref click did not change the page, choose the visual target in this screenshot and call host_page_pointer once with the converted viewport coordinates.${mapping} Tool call id(s): ${ids}.`
}

function compactScreenshotToolMessage(message: ToolMessage, attachment: HostPageScreenshotAttachment): ToolMessage {
    return new ToolMessage({
        content: buildScreenshotToolMessageContent(attachment),
        name: message.name ?? HOST_PAGE_SCREENSHOT_TOOL_NAME,
        tool_call_id: message.tool_call_id,
        status: message.status,
        artifact: message.artifact,
        metadata: message.metadata,
        additional_kwargs: message.additional_kwargs,
        response_metadata: message.response_metadata,
        id: message.id
    })
}

function prepareHostPageScreenshotModelRequest<TRequest extends { messages: BaseMessage[] }>(
    request: TRequest
): TRequest {
    const readyToolCallSet = findReadyToolCallSet(request.messages)
    if (!readyToolCallSet) {
        return request
    }

    const attachments = readyToolCallSet.toolCalls
        .filter((toolCall) => toolCall.name === HOST_PAGE_SCREENSHOT_TOOL_NAME && !!toolCall.id)
        .map((toolCall) => {
            const toolCallId = toolCall.id as string
            const toolMessage = readyToolCallSet.toolMessagesById.get(toolCallId)
            return toolMessage ? getScreenshotAttachment(toolCallId, toolMessage) : null
        })
        .filter((attachment): attachment is HostPageScreenshotAttachment => Boolean(attachment))

    if (attachments.length === 0) {
        return request
    }

    const attachmentsByToolCallId = attachments.reduce<Map<string, HostPageScreenshotAttachment>>((map, attachment) => {
        map.set(attachment.toolCallId, attachment)
        return map
    }, new Map())
    const messages = request.messages.map((message) => {
        if (!isToolMessage(message)) {
            return message
        }

        const attachment = attachmentsByToolCallId.get(message.tool_call_id)
        return attachment ? compactScreenshotToolMessage(message as ToolMessage, attachment) : message
    })

    const attachmentMessage = new HumanMessage({
        content: [
            {
                type: 'text',
                text: buildScreenshotAttachmentText(attachments)
            },
            ...attachments.map((attachment) => ({
                type: 'image_url',
                image_url: {
                    url: attachment.dataUrl,
                    detail: 'high'
                }
            }))
        ]
    })

    return {
        ...request,
        messages: [...messages, attachmentMessage]
    }
}

async function dispatchHostPageWaitToolMessage(
    toolCallId: string,
    input: HostPageWaitInput,
    overrides: {
        status: 'running' | 'success' | 'fail'
        created_date: Date
        end_date?: Date | null
        output?: string
        error?: string
    }
) {
    await dispatchCustomEvent(ChatMessageEventTypeEnum.ON_TOOL_MESSAGE, {
        id: toolCallId,
        tool_call_id: toolCallId,
        category: 'Tool',
        type: ChatMessageStepCategory.Program,
        toolset: BROWSER_AUTOMATION_MIDDLEWARE_NAME,
        tool: HOST_PAGE_WAIT_TOOL_NAME,
        title: HOST_PAGE_WAIT_TOOL_NAME,
        message: HOST_PAGE_TOOL_DISPLAY_MESSAGES[HOST_PAGE_WAIT_TOOL_NAME],
        input,
        ...overrides
    }).catch((error) => {
        console.warn(
            '[BrowserAutomationMiddleware] dispatch wait tool message failed:',
            error instanceof Error ? error.message : String(error)
        )
    })
}

function createHostPageWaitTool() {
    return tool(
        async (input: HostPageWaitInput, config) => {
            const toolCallId = getToolCallId(config)
            const createdAt = new Date()
            await dispatchHostPageWaitToolMessage(toolCallId, input, {
                status: 'running',
                created_date: createdAt,
                end_date: null
            })

            await wait(input.seconds * 1_000)

            const output = `Waited ${formatSeconds(input.seconds)} seconds.`
            await dispatchHostPageWaitToolMessage(toolCallId, input, {
                status: 'success',
                created_date: createdAt,
                end_date: new Date(),
                output
            })
            return output
        },
        {
            name: HOST_PAGE_WAIT_TOOL_NAME,
            description:
                'Wait for a specified duration on the server side before continuing host page automation. Use this when a host page needs time to render, animate, navigate, or settle after an action.',
            schema: hostPageWaitToolSchema
        }
    )
}

@Injectable()
@AgentMiddlewareStrategy(BROWSER_AUTOMATION_MIDDLEWARE_NAME)
export class BrowserAutomationMiddleware extends ClientToolMiddleware {
    override meta: TAgentMiddlewareMeta = {
        name: BROWSER_AUTOMATION_MIDDLEWARE_NAME,
        label: {
            en_US: 'Browser Automation',
            zh_Hans: '浏览器自动化'
        },
        description: {
            en_US: 'Lets ChatKit clients execute a safe Playwright-style subset against their host page.',
            zh_Hans: '允许 ChatKit 客户端在宿主页面执行安全的 Playwright 风格子集操作。'
        },
        icon: {
            type: 'svg',
            value: builtinIcon('browser')
        },
        configSchema: {
            type: 'object',
            properties: {
                allowNavigation: {
                    type: 'boolean',
                    title: {
                        en_US: 'Allow Navigation',
                        zh_Hans: '允许页面跳转'
                    },
                    description: {
                        en_US: 'Expose host_page_navigate so the agent can navigate the host page to HTTP(S) URLs.',
                        zh_Hans: '暴露 host_page_navigate，使智能体可以将宿主页面跳转到 HTTP(S) URL。'
                    },
                    default: true
                }
            }
        } as TAgentMiddlewareMeta['configSchema']
    }

    override async createMiddleware(
        options: ClientToolMiddlewareConfig | BrowserAutomationMiddlewareConfig,
        context: IAgentMiddlewareContext
    ): Promise<AgentMiddleware> {
        const middleware = await Promise.resolve(
            super.createMiddleware(
                {
                    clientTools: createClientTools(options),
                    displayToolset: BROWSER_AUTOMATION_MIDDLEWARE_NAME,
                    displayMessages: HOST_PAGE_TOOL_DISPLAY_MESSAGES,
                    emitToolMessages: true,
                    resolveClientToolMessage: resolveBrowserApproval,
                    transformToolMessage: compactBrowserAutomationToolMessage
                },
                context
            )
        )
        const clientWrapToolCall = middleware.wrapToolCall

        return {
            ...middleware,
            name: BROWSER_AUTOMATION_MIDDLEWARE_NAME,
            tools: [...(middleware.tools ?? []), createHostPageWaitTool()],
            wrapToolCall: clientWrapToolCall
                ? async (request, handler) => {
                      const toolCall = bindLatestV2NavigationPageState(request.toolCall, request.state.messages)
                      const preparedRequest = toolCall === request.toolCall ? request : { ...request, toolCall }
                      const rejection = validateV2BrowserAction(toolCall, request.state.messages)
                      if (rejection) {
                          return rejection
                      }
                      return clientWrapToolCall(preparedRequest, handler)
                  }
                : undefined,
            wrapModelCall: async (request, handler) => {
                const preparedRequest = prepareHostPageScreenshotModelRequest(request)
                return middleware.wrapModelCall
                    ? middleware.wrapModelCall(preparedRequest, handler)
                    : handler(preparedRequest)
            }
        }
    }
}
