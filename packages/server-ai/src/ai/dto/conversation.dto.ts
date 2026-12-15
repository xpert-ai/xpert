import { resourceSkillsSchema } from '../../agent-plugin/commands/agent-plugin-commands.schema'
import { publicFileAsset } from '../../file-understanding/file-asset-public'
import { runtimeMessageContent, runtimePresentationError, usesRuntimePresentation } from '../runtime-presentation'
import { runtimeAgentRunSummary } from '../agent-run-summary'
import type { RuntimeResourceSkillReference } from '@xpert-ai/contracts'
import { readChatMessageEnvelope } from '../../chat-message/message-envelope.schema'
import {
    IChatConversation,
    IChatMessage,
    IChatMessageFeedback,
    TChatConversationOptions,
    TChatConversationStatus,
    TChatFrom,
    TChatAgentRunSummary,
    TSensitiveOperation
} from '@xpert-ai/contracts'
import { Exclude, Expose } from 'class-transformer'
import { readAgentRunSnapshot } from '../../chat-message/agent-run-snapshot'
import { messageBranching } from '../../chat-message/message-branching'
import {
    normalizeRuntimeCapabilitiesSelection,
    type TRuntimeCapabilitiesSelectionWithRecommended
} from '../../shared/agent/runtime-capabilities'

type ChatMessageThirdPartyMetadata = {
    runtimeCapabilities?: unknown
    model?: unknown
}

function isObjectValue(value: unknown): value is object {
    return !!value && typeof value === 'object' && !Array.isArray(value)
}

function readRuntimeCapabilitiesMetadata(value: unknown): unknown {
    if (!isObjectValue(value) || !('runtimeCapabilities' in value)) {
        return undefined
    }

    return (value as ChatMessageThirdPartyMetadata).runtimeCapabilities
}

function readModelMetadata(value: unknown): string | undefined {
    if (!isObjectValue(value) || !('model' in value)) {
        return undefined
    }
    const model = (value as ChatMessageThirdPartyMetadata).model
    return typeof model === 'string' && model.trim() ? model : undefined
}

@Exclude()
export class ConversationDTO {
    @Expose()
    sidebar?: IChatConversation['sidebar']

    @Expose()
    branchSource?: IChatConversation['branchSource']

    @Expose()
    id: string

    @Expose()
    threadId: string

    @Expose()
    title?: string

    @Expose()
    status?: TChatConversationStatus

    @Expose()
    from?: TChatFrom

    @Expose()
    fromEndUserId?: string

    @Expose()
    options?: TChatConversationOptions

    @Expose()
    error?: string

    @Expose()
    operation?: TSensitiveOperation

    @Expose()
    xpertId?: string

    @Expose()
    projectId?: string

    @Expose()
    taskId?: string

    @Expose()
    createdAt?: Date

    @Expose()
    updatedAt?: Date

    constructor(partial: Partial<IChatConversation>) {
        Object.assign(this, partial)
    }
}

@Exclude()
export class ChatMessageDTO {
    @Expose()
    messageEnvelope?: IChatMessage['messageEnvelope']

    @Expose()
    branching?: IChatMessage['branching']

    @Expose()
    historical?: boolean

    @Expose()
    id: string

    @Expose()
    conversationId?: string

    @Expose()
    parentId?: string | null

    @Expose()
    createdInThreadId?: string

    @Expose()
    role?: IChatMessage['role']

    @Expose()
    content?: IChatMessage['content']

    @Expose()
    reasoning?: IChatMessage['reasoning']

    @Expose()
    references?: IChatMessage['references']

    @Expose()
    taskSummary?: IChatMessage['taskSummary']

    /**
     * @deprecated Use `fileAssets` on chat messages for parsed attachments.
     */
    @Expose()
    attachments?: IChatMessage['attachments']

    /**
     * Parsed file-understanding attachments exposed to ChatKit clients.
     */
    @Expose()
    fileAssets?: IChatMessage['fileAssets']

    @Expose()
    status?: IChatMessage['status']

    @Expose()
    error?: string

    @Expose()
    executionId?: string

    /** Present only on human inputs that can be edited into a new branch. */
    @Expose()
    inputCheckpoint?: IChatMessage['inputCheckpoint']

    historicalAgentRuns?: IChatMessage['historicalAgentRuns']

    @Expose()
    agentRuns?: TChatAgentRunSummary[]

    @Expose()
    createdAt?: Date

    @Expose()
    updatedAt?: Date

    @Expose()
    runtimeCapabilities?: TRuntimeCapabilitiesSelectionWithRecommended

    @Expose()
    resourceSkills?: RuntimeResourceSkillReference[]

    @Expose()
    model?: string

    constructor(partial: Partial<IChatMessage>) {
        Object.assign(this, partial)
        this.messageEnvelope = readChatMessageEnvelope(partial)
        this.branching = messageBranching(partial)
        if (partial.historicalAgentRuns) {
            this.agentRuns = readAgentRunSnapshot(partial.historicalAgentRuns)
            this.historical = true
        }
        const runtimeCapabilities = normalizeRuntimeCapabilitiesSelection(
            readRuntimeCapabilitiesMetadata(partial.thirdPartyMessage)
        )
        if (runtimeCapabilities) {
            this.runtimeCapabilities = runtimeCapabilities
        }
        if (isObjectValue(partial.thirdPartyMessage) && 'resourceSkills' in partial.thirdPartyMessage) {
            const parsed = resourceSkillsSchema.safeParse(partial.thirdPartyMessage.resourceSkills)
            if (parsed.success) this.resourceSkills = parsed.data as RuntimeResourceSkillReference[]
        }
        this.model = readModelMetadata(partial.thirdPartyMessage)
        if (usesRuntimePresentation()) {
            this.content = runtimeMessageContent(partial.content)
            this.reasoning = undefined
            this.error = partial.error ? runtimePresentationError(partial.error) : undefined
            this.taskSummary = undefined
            this.runtimeCapabilities = undefined
            this.resourceSkills = undefined
            this.model = undefined
            this.agentRuns = partial.historicalAgentRuns ? this.agentRuns?.map(runtimeAgentRunSummary) : undefined
            this.fileAssets = partial.fileAssets?.map(publicFileAsset)
        }
    }
}

@Exclude()
export class ChatMessageFeedbackDTO {
    @Expose()
    id: string

    @Expose()
    conversationId?: string

    @Expose()
    messageId?: string

    @Expose()
    rating?: IChatMessageFeedback['rating']

    @Expose()
    content?: string

    @Expose()
    createdAt?: Date

    @Expose()
    updatedAt?: Date

    constructor(partial: Partial<IChatMessageFeedback>) {
        Object.assign(this, partial)
    }
}
