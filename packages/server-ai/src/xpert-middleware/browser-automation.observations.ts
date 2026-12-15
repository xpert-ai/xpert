import { AIMessage, BaseMessage, ToolMessage, isAIMessage, isToolMessage } from '@langchain/core/messages'
import type { ClientToolMessageInput } from '@xpert-ai/chatkit-types'
import { randomUUID } from 'node:crypto'
import {
    ReadyToolCallSet,
    HostPageScreenshotMimeType,
    HOST_PAGE_SCREENSHOT_ALLOWED_MIME_TYPES,
    HostPageSnapshotPaginationRequest,
    HOST_PAGE_SNAPSHOT_MAX_PAGE_SIZE,
    HOST_PAGE_SNAPSHOT_DEFAULT_PAGE_SIZE,
    HostPageReadRequest,
    HostPageSnapshotPaginationOptions,
    HOST_PAGE_SNAPSHOT_MAX_STRING_CHARS,
    HOST_PAGE_SNAPSHOT_MAX_ARRAY_ITEMS,
    JsonObject,
    HOST_PAGE_SNAPSHOT_PAGE_STRING_CHARS,
    HOST_PAGE_READABLE_CONTENT_MAX_ITEMS,
    HOST_PAGE_READABLE_CONTENT_STRING_CHARS,
    HOST_PAGE_READABLE_CONTENT_MAX_ROWS,
    HOST_PAGE_READABLE_CONTENT_MAX_OUTLINE_BLOCKS,
    HOST_PAGE_READABLE_CONTENT_MAX_BLOCKS,
    HOST_PAGE_READABLE_CONTENT_MAX_SUGGESTED_READS
} from './browser-automation.tools'

export function findReadyToolCallSet(messages: BaseMessage[]): ReadyToolCallSet | null {
    if (!messages.length) {
        return null
    }

    const trailingToolMessages: ToolMessage[] = []

    for (let index = messages.length - 1; index >= 0; index -= 1) {
        const message = messages[index]
        if (!message || !isToolMessage(message)) {
            if (trailingToolMessages.length === 0 || !isAIMessage(message)) {
                return null
            }

            const aiMessage = message as AIMessage
            const toolCalls = aiMessage.tool_calls ?? []
            if (toolCalls.length === 0) {
                return null
            }

            const expectedToolCallIds = new Set(toolCalls.map((toolCall) => toolCall.id).filter(Boolean))
            const toolMessagesById = trailingToolMessages.reduce<Map<string, ToolMessage>>((map, toolMessage) => {
                if (
                    toolMessage.tool_call_id &&
                    expectedToolCallIds.has(toolMessage.tool_call_id) &&
                    !map.has(toolMessage.tool_call_id)
                ) {
                    map.set(toolMessage.tool_call_id, toolMessage)
                }
                return map
            }, new Map())

            if (
                toolMessagesById.size !== expectedToolCallIds.size ||
                trailingToolMessages.some((toolMessage) => !expectedToolCallIds.has(toolMessage.tool_call_id))
            ) {
                return null
            }

            return {
                toolCalls,
                toolMessagesById
            }
        }

        trailingToolMessages.unshift(message as ToolMessage)
    }

    return null
}

export function readRecord(value: unknown): Record<string, unknown> | null {
    return isObjectRecord(value) ? value : null
}

function isObjectRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function parseToolMessageContent(content: ToolMessage['content']): unknown {
    if (typeof content !== 'string') {
        return null
    }

    try {
        return JSON.parse(content)
    } catch {
        return null
    }
}

export function parseClientToolMessageContent(
    message: ClientToolMessageInput | ToolMessage
): Record<string, unknown> | null {
    const content = message.content
    if (typeof content === 'string') {
        try {
            return readRecord(JSON.parse(content))
        } catch {
            return null
        }
    }
    return readRecord(content)
}

export function readScreenshotMimeType(value: unknown): HostPageScreenshotMimeType | null {
    return typeof value === 'string' && (HOST_PAGE_SCREENSHOT_ALLOWED_MIME_TYPES as readonly string[]).includes(value)
        ? (value as HostPageScreenshotMimeType)
        : null
}

export function readFiniteNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function readBoundedInteger(value: unknown, min: number, max: number): number | null {
    const numberValue = readFiniteNumber(value)
    if (numberValue == null) {
        return null
    }

    const integer = Math.floor(numberValue)
    if (integer < min) {
        return min
    }

    if (integer > max) {
        return max
    }

    return integer
}

export function readNonEmptyString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : undefined
}

export function readStringProperty(record: Record<string, unknown>, key: string): string | undefined {
    return readNonEmptyString(record[key])
}

export function readLowerStringProperty(record: Record<string, unknown>, key: string): string | undefined {
    return readStringProperty(record, key)?.toLowerCase()
}

export function readBooleanProperty(record: Record<string, unknown>, key: string): boolean | undefined {
    const value = record[key]
    return typeof value === 'boolean' ? value : undefined
}

export function readSnapshotPaginationRequest(args: unknown): HostPageSnapshotPaginationRequest {
    const record = readRecord(args)
    const page = readBoundedInteger(record?.page, 1, Number.MAX_SAFE_INTEGER)
    const pageSize =
        readBoundedInteger(record?.pageSize, 1, HOST_PAGE_SNAPSHOT_MAX_PAGE_SIZE) ??
        HOST_PAGE_SNAPSHOT_DEFAULT_PAGE_SIZE
    const snapshotId = readNonEmptyString(record?.snapshotId)
    const pageStateId = readNonEmptyString(record?.pageStateId)
    const includeIndexValue = record ? record.includeIndex : undefined
    const hasPaginationInput =
        !!record && ['page', 'pageSize', 'snapshotId', 'pageStateId', 'includeIndex'].some((key) => key in record)
    const isPageRequest = page != null || snapshotId != null
    const includeIndex = typeof includeIndexValue === 'boolean' ? includeIndexValue : !isPageRequest

    return {
        page: page ?? 1,
        pageSize,
        ...(snapshotId ? { snapshotId } : {}),
        ...(pageStateId ? { pageStateId } : {}),
        includeIndex,
        hasPaginationInput
    }
}

export function readHostPageReadRequest(args: unknown): HostPageReadRequest {
    const record = readRecord(args)
    return {
        maxChars: readBoundedInteger(record?.maxChars, 500, 12_000) ?? 4_000
    }
}

function readExistingSnapshotPagination(result: Record<string, unknown>) {
    const pagination = readRecord(result._xpertPagination)
    if (!pagination) {
        return {}
    }

    return {
        snapshotId: readNonEmptyString(pagination.snapshotId),
        warning: readNonEmptyString(pagination.warning)
    }
}

export function hasSnapshotPagination(result: Record<string, unknown>): boolean {
    const pagination = readRecord(result._xpertPagination)
    return (
        !!pagination &&
        readNonEmptyString(pagination.snapshotId) != null &&
        readFiniteNumber(pagination.page) != null &&
        readFiniteNumber(pagination.pageSize) != null &&
        readFiniteNumber(pagination.pageCount) != null &&
        readFiniteNumber(pagination.totalElements) != null
    )
}

export function resolveSnapshotPaginationOptions(
    result: Record<string, unknown>,
    request: HostPageSnapshotPaginationRequest
): HostPageSnapshotPaginationOptions {
    const existing = readExistingSnapshotPagination(result)
    const snapshotId = request.snapshotId ?? existing.snapshotId ?? randomUUID()
    const warning =
        request.pageStateId &&
        readNonEmptyString(result.pageStateId) &&
        request.pageStateId !== readNonEmptyString(result.pageStateId)
            ? 'Requested pageStateId was not returned. The refreshed snapshot must not be used with the old refs.'
            : request.snapshotId && existing.snapshotId && request.snapshotId !== existing.snapshotId
              ? 'Requested snapshotId was not returned by the client; using refreshed snapshot data.'
              : existing.warning

    return {
        ...request,
        snapshotId,
        ...(warning ? { warning } : {})
    }
}

export function truncateText(value: string, maxChars = HOST_PAGE_SNAPSHOT_MAX_STRING_CHARS): string {
    return value.length > maxChars
        ? `${value.slice(0, maxChars)}... [truncated ${value.length - maxChars} chars]`
        : value
}

export function compactSnapshotValue(
    value: unknown,
    depth = 0,
    maxStringChars = HOST_PAGE_SNAPSHOT_MAX_STRING_CHARS
): unknown {
    if (typeof value === 'string') {
        return truncateText(value, maxStringChars)
    }

    if (value == null || typeof value === 'number' || typeof value === 'boolean') {
        return value
    }

    if (Array.isArray(value)) {
        const maxItems = depth === 0 ? HOST_PAGE_SNAPSHOT_MAX_ARRAY_ITEMS : 2
        const items = value.slice(0, maxItems).map((item) => compactSnapshotValue(item, depth + 1, maxStringChars))
        if (value.length > maxItems) {
            items.push(`[truncated ${value.length - maxItems} items]`)
        }
        return items
    }

    const record = readRecord(value)
    if (!record) {
        return String(value)
    }

    const compacted: JsonObject = {}
    const entries = Object.entries(record)
    for (const [key, entry] of entries.slice(0, 12)) {
        compacted[key] = compactSnapshotValue(entry, depth + 1, maxStringChars)
    }
    if (entries.length > 12) {
        compacted._truncatedKeys = entries.length - 12
    }
    return compacted
}

const HOST_PAGE_READABLE_CONTENT_BLOCK_KEYS = [
    'blockId',
    'type',
    'heading',
    'level',
    'text',
    'selector',
    'rect',
    'preview',
    'itemCount',
    'chars',
    'truncated',
    'readHint'
] as const

function compactReadableContentBlock(block: unknown): unknown {
    const record = readRecord(block)
    if (!record) {
        return compactSnapshotValue(block, 1, HOST_PAGE_SNAPSHOT_PAGE_STRING_CHARS)
    }

    const compacted: JsonObject = {}
    for (const key of HOST_PAGE_READABLE_CONTENT_BLOCK_KEYS) {
        if (key in record) {
            compacted[key] = compactSnapshotValue(record[key], 1, HOST_PAGE_SNAPSHOT_PAGE_STRING_CHARS)
        }
    }

    if (Array.isArray(record.fields)) {
        compacted.fields = record.fields
            .slice(0, HOST_PAGE_READABLE_CONTENT_MAX_ITEMS)
            .map((field) => compactSnapshotValue(field, 1, HOST_PAGE_READABLE_CONTENT_STRING_CHARS))
        if (record.fields.length > HOST_PAGE_READABLE_CONTENT_MAX_ITEMS) {
            compacted._truncatedFields = record.fields.length - HOST_PAGE_READABLE_CONTENT_MAX_ITEMS
        }
    }

    if (Array.isArray(record.items)) {
        compacted.items = record.items
            .slice(0, HOST_PAGE_READABLE_CONTENT_MAX_ITEMS)
            .map((item) => compactSnapshotValue(item, 1, HOST_PAGE_READABLE_CONTENT_STRING_CHARS))
        if (record.items.length > HOST_PAGE_READABLE_CONTENT_MAX_ITEMS) {
            compacted._truncatedItems = record.items.length - HOST_PAGE_READABLE_CONTENT_MAX_ITEMS
        }
    }

    if (Array.isArray(record.headers)) {
        compacted.headers = record.headers
            .slice(0, HOST_PAGE_READABLE_CONTENT_MAX_ITEMS)
            .map((header) => compactSnapshotValue(header, 1, HOST_PAGE_READABLE_CONTENT_STRING_CHARS))
    }

    if (Array.isArray(record.rows)) {
        compacted.rows = record.rows
            .slice(0, HOST_PAGE_READABLE_CONTENT_MAX_ROWS)
            .map((row) => compactSnapshotValue(row, 1, HOST_PAGE_READABLE_CONTENT_STRING_CHARS))
        if (record.rows.length > HOST_PAGE_READABLE_CONTENT_MAX_ROWS) {
            compacted._truncatedRows = record.rows.length - HOST_PAGE_READABLE_CONTENT_MAX_ROWS
        }
    }

    return compacted
}

const HOST_PAGE_READABLE_CONTENT_OUTLINE_KEYS = [
    'index',
    'blockId',
    'type',
    'heading',
    'level',
    'itemCount',
    'chars',
    'truncated'
] as const

function compactReadableContentOutlineItem(item: unknown, index: number): unknown {
    const record = readRecord(item)
    if (!record) {
        return compactSnapshotValue(item, 1, HOST_PAGE_READABLE_CONTENT_STRING_CHARS)
    }

    const compacted: JsonObject = {}
    for (const key of HOST_PAGE_READABLE_CONTENT_OUTLINE_KEYS) {
        if (key in record) {
            compacted[key] = compactSnapshotValue(record[key], 1, HOST_PAGE_READABLE_CONTENT_STRING_CHARS)
        }
    }
    if (!('index' in compacted)) {
        compacted.index = index
    }
    return compacted
}

function buildReadableContentOutline(record: Record<string, unknown>): unknown[] {
    const outline = Array.isArray(record.outline) ? record.outline : undefined
    const source = outline ?? (Array.isArray(record.blocks) ? record.blocks : [])
    return source
        .slice(0, HOST_PAGE_READABLE_CONTENT_MAX_OUTLINE_BLOCKS)
        .map((item, index) => compactReadableContentOutlineItem(item, index))
}

const HOST_PAGE_READABLE_CONTENT_SUGGESTED_READ_KEYS = ['blockId', 'type', 'heading', 'reason', 'args'] as const

function compactSuggestedRead(item: unknown): unknown {
    const record = readRecord(item)
    if (!record) {
        return compactSnapshotValue(item, 1, HOST_PAGE_READABLE_CONTENT_STRING_CHARS)
    }

    const compacted: JsonObject = {}
    for (const key of HOST_PAGE_READABLE_CONTENT_SUGGESTED_READ_KEYS) {
        if (key in record) {
            compacted[key] = compactSnapshotValue(record[key], 1, HOST_PAGE_READABLE_CONTENT_STRING_CHARS)
        }
    }
    return compacted
}

export function compactReadableContent(value: unknown): unknown {
    const record = readRecord(value)
    if (!record) {
        return compactSnapshotValue(value)
    }

    const compacted: JsonObject = {}
    for (const key of ['totalBlocks', 'truncated', 'coverage', 'warnings'] as const) {
        if (key in record) {
            compacted[key] = compactSnapshotValue(record[key], 1, HOST_PAGE_SNAPSHOT_PAGE_STRING_CHARS)
        }
    }

    const blocks = Array.isArray(record.blocks) ? record.blocks : []
    compacted.blocks = blocks.slice(0, HOST_PAGE_READABLE_CONTENT_MAX_BLOCKS).map(compactReadableContentBlock)
    if (blocks.length > HOST_PAGE_READABLE_CONTENT_MAX_BLOCKS) {
        compacted._truncatedBlocks = blocks.length - HOST_PAGE_READABLE_CONTENT_MAX_BLOCKS
    }
    compacted.outline = buildReadableContentOutline(record)
    if (
        (Array.isArray(record.outline) && record.outline.length > HOST_PAGE_READABLE_CONTENT_MAX_OUTLINE_BLOCKS) ||
        (!Array.isArray(record.outline) && blocks.length > HOST_PAGE_READABLE_CONTENT_MAX_OUTLINE_BLOCKS)
    ) {
        compacted._truncatedOutline =
            (Array.isArray(record.outline) ? record.outline.length : blocks.length) -
            HOST_PAGE_READABLE_CONTENT_MAX_OUTLINE_BLOCKS
    }

    if (Array.isArray(record.suggestedReads)) {
        compacted.suggestedReads = record.suggestedReads
            .slice(0, HOST_PAGE_READABLE_CONTENT_MAX_SUGGESTED_READS)
            .map(compactSuggestedRead)
        if (record.suggestedReads.length > HOST_PAGE_READABLE_CONTENT_MAX_SUGGESTED_READS) {
            compacted._truncatedSuggestedReads =
                record.suggestedReads.length - HOST_PAGE_READABLE_CONTENT_MAX_SUGGESTED_READS
        }
    }

    return compacted
}

const HOST_PAGE_READ_RESULT_KEYS = [
    'blockId',
    'type',
    'heading',
    'level',
    'text',
    'selector',
    'rect',
    'preview',
    'itemCount',
    'scope',
    'page',
    'pageSize',
    'pageCount',
    'nextPage',
    'chars',
    'truncated',
    'budgetExceeded',
    'warning',
    'coverage',
    'warnings',
    'readHint'
] as const

type HostPageReadCompactionLimits = {
    blockLimit: number
    itemLimit: number
    rowLimit: number
}

function addLimitedArray(
    compacted: JsonObject,
    record: Record<string, unknown>,
    key: string,
    limit: number,
    truncatedKey: string
) {
    const values = record[key]
    if (!Array.isArray(values)) {
        return
    }

    compacted[key] = values
        .slice(0, limit)
        .map((item) => compactSnapshotValue(item, 1, HOST_PAGE_READABLE_CONTENT_STRING_CHARS))
    if (values.length > limit) {
        compacted[truncatedKey] = values.length - limit
    }
}

function compactHostPageReadResult(
    result: Record<string, unknown>,
    originalContentLength: number,
    limits: HostPageReadCompactionLimits
): JsonObject {
    const compacted: JsonObject = {}

    for (const key of HOST_PAGE_READ_RESULT_KEYS) {
        if (key in result) {
            compacted[key] = compactSnapshotValue(result[key], 1, HOST_PAGE_SNAPSHOT_PAGE_STRING_CHARS)
        }
    }

    addLimitedArray(compacted, result, 'fields', limits.itemLimit, '_truncatedFields')
    addLimitedArray(compacted, result, 'items', limits.itemLimit, '_truncatedItems')
    addLimitedArray(compacted, result, 'headers', limits.itemLimit, '_truncatedHeaders')
    addLimitedArray(compacted, result, 'rows', limits.rowLimit, '_truncatedRows')

    if (Array.isArray(result.blocks)) {
        compacted.blocks = result.blocks.slice(0, limits.blockLimit).map(compactReadableContentBlock)
        if (result.blocks.length > limits.blockLimit) {
            compacted._truncatedBlocks = result.blocks.length - limits.blockLimit
        }
    }

    compacted.truncated = true
    compacted._xpertCompaction = {
        compacted: true,
        reason: 'host_page_read output compacted before model continuation and message persistence',
        originalContentLength
    }

    return compacted
}

function buildCompactedHostPageReadPayload(
    payload: Record<string, unknown>,
    result: Record<string, unknown>,
    originalContentLength: number,
    limits: HostPageReadCompactionLimits
): JsonObject {
    const compactedPayload: JsonObject = {
        ok: typeof payload.ok === 'boolean' ? payload.ok : true,
        result: compactHostPageReadResult(result, originalContentLength, limits)
    }

    if (typeof payload.error === 'string') {
        compactedPayload.error = truncateText(payload.error, HOST_PAGE_READABLE_CONTENT_STRING_CHARS)
    }

    return compactedPayload
}

export function buildMinimalHostPageReadPayload(
    payload: Record<string, unknown>,
    result: Record<string, unknown>,
    originalContentLength: number
): JsonObject {
    const compactedResult: JsonObject = {}
    for (const key of ['blockId', 'type', 'heading', 'scope', 'page', 'pageCount', 'nextPage', 'chars'] as const) {
        if (key in result) {
            compactedResult[key] = compactSnapshotValue(result[key], 1, HOST_PAGE_READABLE_CONTENT_STRING_CHARS)
        }
    }
    compactedResult.pageSize = 0
    compactedResult.truncated = true
    compactedResult.budgetExceeded = true
    compactedResult.warning =
        'Read result exceeded maxChars; retry with a smaller pageSize or a narrower blockId/query.'
    compactedResult._xpertCompaction = {
        compacted: true,
        reason: 'host_page_read output compacted to maxChars fallback',
        originalContentLength
    }

    const compactedPayload: JsonObject = {
        ok: typeof payload.ok === 'boolean' ? payload.ok : true,
        result: compactedResult
    }
    if (typeof payload.error === 'string') {
        compactedPayload.error = truncateText(payload.error, HOST_PAGE_READABLE_CONTENT_STRING_CHARS)
    }
    return compactedPayload
}

export function stringifyCompactedHostPageReadPayload(
    payload: Record<string, unknown>,
    result: Record<string, unknown>,
    originalContentLength: number,
    request: HostPageReadRequest
): string {
    const limitSteps: HostPageReadCompactionLimits[] = [
        {
            blockLimit: HOST_PAGE_READABLE_CONTENT_MAX_BLOCKS,
            itemLimit: HOST_PAGE_READABLE_CONTENT_MAX_ITEMS,
            rowLimit: HOST_PAGE_READABLE_CONTENT_MAX_ROWS
        },
        { blockLimit: 8, itemLimit: 2, rowLimit: 1 },
        { blockLimit: 4, itemLimit: 1, rowLimit: 1 },
        { blockLimit: 2, itemLimit: 1, rowLimit: 0 },
        { blockLimit: 1, itemLimit: 0, rowLimit: 0 },
        { blockLimit: 0, itemLimit: 0, rowLimit: 0 }
    ]

    for (const limits of limitSteps) {
        const compacted = JSON.stringify(
            buildCompactedHostPageReadPayload(payload, result, originalContentLength, limits)
        )
        if (compacted.length <= request.maxChars) {
            return compacted
        }
    }

    return JSON.stringify(buildMinimalHostPageReadPayload(payload, result, originalContentLength))
}

export function getSerializedLength(value: unknown): number {
    if (value == null) {
        return 0
    }

    if (typeof value === 'string') {
        return value.length
    }

    try {
        const serialized = JSON.stringify(value)
        return typeof serialized === 'string' ? serialized.length : 0
    } catch {
        return String(value).length
    }
}

export function readSnapshotPayload(
    value: unknown
): { payload: Record<string, unknown>; result: Record<string, unknown> } | null {
    const parsed = typeof value === 'string' ? parseToolMessageContent(value) : value
    const payload = readRecord(parsed)
    const result = payload ? readRecord(payload.result) : null
    return payload && result ? { payload, result } : null
}
