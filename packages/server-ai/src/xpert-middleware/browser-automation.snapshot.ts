import { BaseMessage, ToolMessage, isToolMessage } from '@langchain/core/messages'
import type { ToolCall } from '@langchain/core/messages/tool'
import {
    HOST_PAGE_SNAPSHOT_MAX_STRING_CHARS,
    JsonObject,
    HOST_PAGE_SNAPSHOT_PAGE_STRING_CHARS,
    IndexedSnapshotElement,
    HOST_PAGE_SNAPSHOT_MAX_CRITICAL_BUTTONS,
    HOST_PAGE_SNAPSHOT_PAGE_SAMPLE_COUNT,
    HostPageSnapshotPaginationOptions,
    HostPageSnapshotPaginationRequest,
    HOST_PAGE_SNAPSHOT_MAX_CONTENT_CHARS,
    HOST_PAGE_SNAPSHOT_TOOL_NAME,
    HostPageReadRequest,
    HOST_PAGE_READ_TOOL_NAME
} from './browser-automation.tools'
import {
    readRecord,
    compactSnapshotValue,
    readStringProperty,
    truncateText,
    readBooleanProperty,
    readLowerStringProperty,
    compactReadableContent,
    readNonEmptyString,
    hasSnapshotPagination,
    resolveSnapshotPaginationOptions,
    readSnapshotPayload,
    getSerializedLength,
    readSnapshotPaginationRequest,
    parseToolMessageContent,
    stringifyCompactedHostPageReadPayload,
    buildMinimalHostPageReadPayload,
    readHostPageReadRequest
} from './browser-automation.observations'

const HOST_PAGE_SNAPSHOT_RESULT_KEYS = [
    'url',
    'title',
    'pageStateId',
    'documents',
    'viewport',
    'scroll',
    'pageState',
    'capabilities',
    'networkState',
    'console',
    'errors',
    'readableContent'
] as const

const HOST_PAGE_SNAPSHOT_ELEMENT_KEYS = [
    'documentRef',
    'ref',
    'axRef',
    'role',
    'name',
    'label',
    'groupLabel',
    'tag',
    'type',
    'text',
    'selector',
    'testId',
    'value',
    'options',
    'selectedLabel',
    'placeholder',
    'enabled',
    'visible',
    'receivesEvents',
    'actionable',
    'occludedBy',
    'safeClickPoints',
    'checked',
    'rect',
    'center',
    'nearbyText'
] as const

function compactSnapshotElement(element: unknown, maxStringChars = HOST_PAGE_SNAPSHOT_MAX_STRING_CHARS): unknown {
    const record = readRecord(element)
    if (!record) {
        return compactSnapshotValue(element, 1, maxStringChars)
    }

    const compacted: JsonObject = {}
    for (const key of HOST_PAGE_SNAPSHOT_ELEMENT_KEYS) {
        if (key in record) {
            compacted[key] = compactSnapshotValue(record[key], 1, maxStringChars)
        }
    }
    return compacted
}

function buildSnapshotElementIndexEntry(element: unknown, index: number): JsonObject {
    const compacted = compactSnapshotElement(element, HOST_PAGE_SNAPSHOT_PAGE_STRING_CHARS)
    const record = readRecord(compacted)
    return record ? { index, ...record } : { index, value: compacted }
}

function buildSnapshotElementSummary(element: unknown, index: number): JsonObject {
    const record = readRecord(element)
    if (!record) {
        return { index }
    }

    const summary: JsonObject = { index }
    for (const key of ['ref', 'role', 'label', 'name', 'text', 'selector'] as const) {
        const value = readStringProperty(record, key)
        if (value) {
            summary[key] = truncateText(value, 80)
        }
    }

    const checked = readBooleanProperty(record, 'checked')
    if (checked != null) {
        summary.checked = checked
    }

    return summary
}

function isStateControlElement(element: unknown): boolean {
    const record = readRecord(element)
    if (!record) {
        return false
    }

    const role = readLowerStringProperty(record, 'role')
    const tag = readLowerStringProperty(record, 'tag')
    const type = readLowerStringProperty(record, 'type')

    return (
        role === 'checkbox' ||
        role === 'radio' ||
        role === 'switch' ||
        typeof record.checked === 'boolean' ||
        (tag === 'input' && (type === 'checkbox' || type === 'radio'))
    )
}

function isActionButtonElement(element: unknown): boolean {
    const record = readRecord(element)
    if (!record) {
        return false
    }

    const role = readLowerStringProperty(record, 'role')
    const tag = readLowerStringProperty(record, 'tag')
    const isButtonLike = role === 'button' || role === 'link' || tag === 'button'

    return (
        isButtonLike &&
        readBooleanProperty(record, 'visible') !== false &&
        readBooleanProperty(record, 'actionable') !== false &&
        readBooleanProperty(record, 'enabled') !== false
    )
}

function selectSpreadItems(items: IndexedSnapshotElement[], maxItems: number): IndexedSnapshotElement[] {
    if (items.length <= maxItems) {
        return items
    }

    if (maxItems <= 1) {
        return items.slice(0, maxItems)
    }

    const selected = new Map<number, IndexedSnapshotElement>()
    for (let index = 0; index < maxItems; index += 1) {
        const itemIndex = Math.round((index * (items.length - 1)) / (maxItems - 1))
        const item = items[itemIndex]
        if (item) {
            selected.set(item.index, item)
        }
    }

    for (const item of items) {
        if (selected.size >= maxItems) {
            break
        }
        selected.set(item.index, item)
    }

    return Array.from(selected.values()).sort((left, right) => left.index - right.index)
}

function buildCriticalElementsIndex(elements: unknown[]): JsonObject[] {
    const indexedElements = elements.map((element, index) => ({ index, element }))
    const stateControls = indexedElements.filter(({ element }) => isStateControlElement(element))
    const stateControlIndexes = new Set(stateControls.map(({ index }) => index))
    const actionButtons = indexedElements.filter(
        ({ element, index }) => !stateControlIndexes.has(index) && isActionButtonElement(element)
    )
    const selectedButtons = selectSpreadItems(actionButtons, HOST_PAGE_SNAPSHOT_MAX_CRITICAL_BUTTONS)
    const selected = new Map<number, IndexedSnapshotElement>()

    for (const item of [...stateControls, ...selectedButtons]) {
        selected.set(item.index, item)
    }

    return Array.from(selected.values())
        .sort((left, right) => left.index - right.index)
        .map(({ element, index }) => buildSnapshotElementIndexEntry(element, index))
}

function buildPageSummaries(elements: unknown[], pageSize: number): JsonObject[] {
    const pageCount = Math.ceil(elements.length / pageSize)
    return Array.from({ length: pageCount }, (_, pageIndex) => {
        const startIndex = pageIndex * pageSize
        const pageElements = elements.slice(startIndex, startIndex + pageSize)
        const roles: JsonObject = {}

        for (const element of pageElements) {
            const record = readRecord(element)
            const role = record ? readStringProperty(record, 'role') : undefined
            if (role) {
                const roleCount = roles[role]
                roles[role] = (typeof roleCount === 'number' ? roleCount : 0) + 1
            }
        }

        return {
            page: pageIndex + 1,
            startIndex,
            endIndex: startIndex + pageElements.length - 1,
            elementCount: pageElements.length,
            roles,
            samples: pageElements
                .slice(0, HOST_PAGE_SNAPSHOT_PAGE_SAMPLE_COUNT)
                .map((element, elementIndex) => buildSnapshotElementSummary(element, startIndex + elementIndex))
        }
    })
}

function buildCompactedSnapshotPayload(
    payload: Record<string, unknown>,
    result: Record<string, unknown>,
    originalContentLength: number,
    options: HostPageSnapshotPaginationOptions,
    returnedElementCount?: number
): JsonObject {
    const elements = Array.isArray(result.elements) ? result.elements : []
    const compactedResult: JsonObject = {}

    for (const key of HOST_PAGE_SNAPSHOT_RESULT_KEYS) {
        if (key in result) {
            compactedResult[key] =
                key === 'readableContent' ? compactReadableContent(result[key]) : compactSnapshotValue(result[key])
        }
    }

    const pageCount = elements.length > 0 ? Math.ceil(elements.length / options.pageSize) : 0
    const page = pageCount > 0 ? Math.min(options.page, pageCount) : 1
    const startIndex = pageCount > 0 ? (page - 1) * options.pageSize : 0
    const pageElements = elements.slice(startIndex, startIndex + (returnedElementCount ?? options.pageSize))

    compactedResult.elements = pageElements.map((element) =>
        compactSnapshotElement(element, HOST_PAGE_SNAPSHOT_PAGE_STRING_CHARS)
    )
    if (options.includeIndex) {
        compactedResult.pages = buildPageSummaries(elements, options.pageSize)
        compactedResult.criticalElements = buildCriticalElementsIndex(elements)
    }
    compactedResult._xpertPagination = {
        snapshotId: options.snapshotId,
        ...(readNonEmptyString(result.pageStateId) ? { pageStateId: readNonEmptyString(result.pageStateId) } : {}),
        page,
        pageSize: options.pageSize,
        pageCount,
        totalElements: elements.length,
        indexIncluded: options.includeIndex,
        ...(options.warning ? { warning: options.warning } : {})
    }
    compactedResult._xpertCompaction = {
        compacted: true,
        reason: 'host_page_snapshot output compacted before model continuation and message persistence',
        originalContentLength,
        originalElementCount: elements.length,
        keptElementCount: pageElements.length
    }

    const compactedPayload: JsonObject = {
        ok: typeof payload.ok === 'boolean' ? payload.ok : true,
        result: compactedResult
    }

    if (typeof payload.error === 'string') {
        compactedPayload.error = truncateText(payload.error)
    }

    return compactedPayload
}

function getSnapshotElementCount(result: Record<string, unknown>): number {
    return Array.isArray(result.elements) ? result.elements.length : 0
}

function shouldCompactSnapshot(
    result: Record<string, unknown>,
    serializedLength: number,
    request: HostPageSnapshotPaginationRequest
): boolean {
    if (hasSnapshotPagination(result) && serializedLength <= HOST_PAGE_SNAPSHOT_MAX_CONTENT_CHARS) {
        return false
    }

    return (
        request.hasPaginationInput ||
        serializedLength > HOST_PAGE_SNAPSHOT_MAX_CONTENT_CHARS ||
        getSnapshotElementCount(result) > request.pageSize
    )
}

function stringifyCompactedSnapshotPayload(
    payload: Record<string, unknown>,
    result: Record<string, unknown>,
    originalContentLength: number,
    request: HostPageSnapshotPaginationRequest
): string {
    const elements = Array.isArray(result.elements) ? result.elements : []
    const options = resolveSnapshotPaginationOptions(result, request)
    const pageCount = elements.length > 0 ? Math.ceil(elements.length / options.pageSize) : 0
    const page = pageCount > 0 ? Math.min(options.page, pageCount) : 1
    const startIndex = pageCount > 0 ? (page - 1) * options.pageSize : 0
    const availablePageElementCount = Math.max(0, Math.min(options.pageSize, elements.length - startIndex))
    let keptElementCount = availablePageElementCount

    while (keptElementCount >= 0) {
        const compacted = JSON.stringify(
            buildCompactedSnapshotPayload(payload, result, originalContentLength, options, keptElementCount)
        )
        if (compacted.length <= HOST_PAGE_SNAPSHOT_MAX_CONTENT_CHARS || keptElementCount === 0) {
            return compacted
        }
        keptElementCount = Math.floor(keptElementCount / 2)
    }

    return JSON.stringify(buildCompactedSnapshotPayload(payload, result, originalContentLength, options, 0))
}

function parseCompactedSnapshotPayload(
    payload: Record<string, unknown>,
    result: Record<string, unknown>,
    originalContentLength: number,
    request: HostPageSnapshotPaginationRequest
): JsonObject {
    try {
        const compacted = JSON.parse(stringifyCompactedSnapshotPayload(payload, result, originalContentLength, request))
        const record = readRecord(compacted)
        return (
            record ??
            buildCompactedSnapshotPayload(
                payload,
                result,
                originalContentLength,
                resolveSnapshotPaginationOptions(result, request),
                0
            )
        )
    } catch {
        return buildCompactedSnapshotPayload(
            payload,
            result,
            originalContentLength,
            resolveSnapshotPaginationOptions(result, request),
            0
        )
    }
}

function compactHostPageSnapshotArtifact(
    artifact: unknown,
    artifactLength: number,
    request: HostPageSnapshotPaginationRequest
): unknown {
    const snapshot = readSnapshotPayload(artifact)
    if (!snapshot) {
        return {
            type: HOST_PAGE_SNAPSHOT_TOOL_NAME,
            _xpertCompaction: {
                compacted: true,
                reason: 'host_page_snapshot artifact replaced before model continuation and message persistence',
                originalArtifactLength: artifactLength
            }
        }
    }

    return parseCompactedSnapshotPayload(snapshot.payload, snapshot.result, artifactLength, request)
}

function compactHostPageSnapshotToolMessage(message: ToolMessage, toolCall?: ToolCall): ToolMessage {
    if (typeof message.content !== 'string') {
        return message
    }

    const snapshot = readSnapshotPayload(message.content)
    if (!snapshot) {
        return message
    }

    const artifactLength = getSerializedLength(message.artifact)
    const artifactSnapshot = message.artifact ? readSnapshotPayload(message.artifact) : null
    const paginationRequest = readSnapshotPaginationRequest(toolCall?.args)
    const shouldCompactContent = shouldCompactSnapshot(snapshot.result, message.content.length, paginationRequest)
    const shouldCompactArtifact =
        artifactLength > HOST_PAGE_SNAPSHOT_MAX_CONTENT_CHARS ||
        (artifactSnapshot ? shouldCompactSnapshot(artifactSnapshot.result, artifactLength, paginationRequest) : false)

    if (!shouldCompactContent && !shouldCompactArtifact) {
        return message
    }

    const content = shouldCompactContent
        ? stringifyCompactedSnapshotPayload(
              snapshot.payload,
              snapshot.result,
              message.content.length,
              paginationRequest
          )
        : message.content
    const artifact = shouldCompactArtifact
        ? compactHostPageSnapshotArtifact(message.artifact, artifactLength, paginationRequest)
        : message.artifact

    return new ToolMessage({
        content,
        name: message.name ?? HOST_PAGE_SNAPSHOT_TOOL_NAME,
        tool_call_id: message.tool_call_id,
        status: message.status,
        artifact,
        metadata: message.metadata,
        additional_kwargs: message.additional_kwargs,
        response_metadata: message.response_metadata,
        id: message.id
    })
}

function compactHostPageReadArtifact(artifact: unknown, artifactLength: number, request: HostPageReadRequest): unknown {
    const readPayload = readSnapshotPayload(artifact)
    if (!readPayload) {
        return {
            type: HOST_PAGE_READ_TOOL_NAME,
            _xpertCompaction: {
                compacted: true,
                reason: 'host_page_read artifact replaced before model continuation and message persistence',
                originalArtifactLength: artifactLength
            }
        }
    }

    const compacted = parseToolMessageContent(
        stringifyCompactedHostPageReadPayload(readPayload.payload, readPayload.result, artifactLength, request)
    )
    return compacted ?? buildMinimalHostPageReadPayload(readPayload.payload, readPayload.result, artifactLength)
}

function compactHostPageReadToolMessage(message: ToolMessage, toolCall?: ToolCall): ToolMessage {
    if (typeof message.content !== 'string') {
        return message
    }

    const readPayload = readSnapshotPayload(message.content)
    if (!readPayload) {
        return message
    }

    const request = readHostPageReadRequest(toolCall?.args)
    const artifactLength = getSerializedLength(message.artifact)
    const shouldCompactContent = message.content.length > request.maxChars
    const shouldCompactArtifact = artifactLength > request.maxChars

    if (!shouldCompactContent && !shouldCompactArtifact) {
        return message
    }

    const content = shouldCompactContent
        ? stringifyCompactedHostPageReadPayload(
              readPayload.payload,
              readPayload.result,
              message.content.length,
              request
          )
        : message.content
    const artifact = shouldCompactArtifact
        ? compactHostPageReadArtifact(message.artifact, artifactLength, request)
        : message.artifact

    return new ToolMessage({
        content,
        name: message.name ?? HOST_PAGE_READ_TOOL_NAME,
        tool_call_id: message.tool_call_id,
        status: message.status,
        artifact,
        metadata: message.metadata,
        additional_kwargs: message.additional_kwargs,
        response_metadata: message.response_metadata,
        id: message.id
    })
}

const HOST_PAGE_ACTION_TOOL_NAMES = new Set([
    'host_page_click',
    'host_page_fill',
    'host_page_press',
    'host_page_select',
    'host_page_scroll',
    'host_page_navigate',
    'host_page_hover',
    'host_page_focus',
    'host_page_pointer'
])

const HOST_PAGE_ALWAYS_TARGETED_TOOL_NAMES = new Set([
    'host_page_click',
    'host_page_fill',
    'host_page_select',
    'host_page_hover',
    'host_page_focus',
    'host_page_pointer',
    'host_page_wait_for'
])

const HOST_PAGE_TARGET_ARGUMENT_NAMES = ['ref', 'axRef', 'selector', 'testId', 'role', 'name', 'text'] as const

function findLatestV2BrowserSnapshot(messages: BaseMessage[]): { pageStateId: string; stale: boolean } | null {
    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index]
        if (!message || !isToolMessage(message) || message.name !== HOST_PAGE_SNAPSHOT_TOOL_NAME) {
            continue
        }

        const payload = readRecord(parseToolMessageContent((message as ToolMessage).content))
        const result = payload ? readRecord(payload.result) : null
        const capabilities = result ? readRecord(result.capabilities) : null
        const pageStateId = readNonEmptyString(result?.pageStateId)
        if (capabilities?.targetingVersion !== 2 || !pageStateId) {
            return null
        }

        const stale = messages.slice(index + 1).some((candidate) => {
            if (!isToolMessage(candidate) || !HOST_PAGE_ACTION_TOOL_NAMES.has(candidate.name ?? '')) {
                return false
            }
            const candidatePayload = readRecord(parseToolMessageContent((candidate as ToolMessage).content))
            const candidateResult = candidatePayload ? readRecord(candidatePayload.result) : null
            return candidateResult?.requiresFreshSnapshot === true
        })
        return { pageStateId, stale }
    }

    return null
}

export function bindLatestV2NavigationPageState(toolCall: ToolCall, messages: BaseMessage[]): ToolCall {
    if (toolCall.name !== 'host_page_navigate') {
        return toolCall
    }

    const args = readRecord(toolCall.args) ?? {}
    if (readNonEmptyString(args.pageStateId)) {
        return toolCall
    }

    const snapshot = findLatestV2BrowserSnapshot(messages)
    if (!snapshot || snapshot.stale) {
        return toolCall
    }

    return {
        ...toolCall,
        args: {
            ...args,
            pageStateId: snapshot.pageStateId
        }
    }
}

export function validateV2BrowserAction(toolCall: ToolCall, messages: BaseMessage[]): ToolMessage | null {
    if (!HOST_PAGE_ACTION_TOOL_NAMES.has(toolCall.name) && toolCall.name !== 'host_page_wait_for') {
        return null
    }
    const snapshot = findLatestV2BrowserSnapshot(messages)
    if (!snapshot) {
        return null
    }
    const args = readRecord(toolCall.args) ?? {}
    const toolCallId = toolCall.id
    if (!toolCallId) {
        throw new Error('Invalid browser automation tool call: tool call id is required.')
    }
    const reject = (
        code: 'stale_page_state' | 'unsupported_target_scope',
        message: string,
        requiresFreshSnapshot = false
    ) =>
        new ToolMessage({
            content: JSON.stringify({
                ok: false,
                code,
                message,
                recoverable: true,
                dispatched: false,
                outcome: 'rejected_before_execution',
                requiresFreshSnapshot,
                ...(requiresFreshSnapshot ? { invalidatedPageStateId: snapshot.pageStateId } : {})
            }),
            name: toolCall.name,
            tool_call_id: toolCallId,
            status: 'error'
        })

    if (snapshot.stale) {
        return reject(
            'stale_page_state',
            'The latest v2 browser snapshot was invalidated by a previous action. Take a fresh snapshot.',
            true
        )
    }

    if (readNonEmptyString(args.pageStateId) !== snapshot.pageStateId) {
        return reject(
            'stale_page_state',
            'The action must use the pageStateId from the latest v2 browser snapshot.',
            true
        )
    }

    const hasTargetArgument = HOST_PAGE_TARGET_ARGUMENT_NAMES.some((key) => readNonEmptyString(args[key]))
    const requiresDocumentRef = HOST_PAGE_ALWAYS_TARGETED_TOOL_NAMES.has(toolCall.name) || hasTargetArgument
    if (requiresDocumentRef && !readNonEmptyString(args.documentRef)) {
        return reject('unsupported_target_scope', 'A v2 browser target action must include documentRef.')
    }

    return null
}

function markLegacyBrowserActionResult(message: ToolMessage): ToolMessage {
    if (message.status === 'error' || typeof message.content !== 'string') {
        return message
    }
    const payload = readRecord(parseToolMessageContent(message.content))
    const result = payload ? readRecord(payload.result) : null
    if (!payload || !result || typeof result.outcome === 'string') {
        return message
    }

    return new ToolMessage({
        content: JSON.stringify({
            ...payload,
            result: {
                ...result,
                outcome: 'executed_unverified',
                legacyUnverified: true
            }
        }),
        name: message.name,
        tool_call_id: message.tool_call_id,
        status: message.status,
        artifact: message.artifact,
        metadata: message.metadata,
        additional_kwargs: message.additional_kwargs,
        response_metadata: message.response_metadata,
        id: message.id
    })
}

export function compactBrowserAutomationToolMessage(message: ToolMessage, toolCall: ToolCall): ToolMessage {
    if (toolCall.name === HOST_PAGE_SNAPSHOT_TOOL_NAME || message.name === HOST_PAGE_SNAPSHOT_TOOL_NAME) {
        return compactHostPageSnapshotToolMessage(message, toolCall)
    }

    if (toolCall.name === HOST_PAGE_READ_TOOL_NAME || message.name === HOST_PAGE_READ_TOOL_NAME) {
        return compactHostPageReadToolMessage(message, toolCall)
    }

    if (
        HOST_PAGE_ACTION_TOOL_NAMES.has(toolCall.name) ||
        (message.name && HOST_PAGE_ACTION_TOOL_NAMES.has(message.name))
    ) {
        return markLegacyBrowserActionResult(message)
    }

    return message
}
