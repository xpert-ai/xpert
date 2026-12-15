import { AIMessage, ToolMessage } from '@langchain/core/messages'
import { InferInteropZodInput } from '@langchain/core/utils/types'
import { z } from 'zod/v3'
import { ClientToolMiddlewareConfig } from './client-tool.middleware'

export const BROWSER_AUTOMATION_MIDDLEWARE_NAME = 'browser-automation'

export const HOST_PAGE_WAIT_TOOL_NAME = 'host_page_wait'

export const HOST_PAGE_SNAPSHOT_TOOL_NAME = 'host_page_snapshot'

export const HOST_PAGE_READ_TOOL_NAME = 'host_page_read'

export const HOST_PAGE_SCREENSHOT_TOOL_NAME = 'host_page_screenshot'

const HOST_PAGE_WAIT_MIN_SECONDS = 3

const HOST_PAGE_WAIT_MAX_SECONDS = 60

export const HOST_PAGE_SCREENSHOT_ALLOWED_MIME_TYPES = ['image/png', 'image/jpeg'] as const

export const HOST_PAGE_SNAPSHOT_DEFAULT_PAGE_SIZE = 30

export const HOST_PAGE_SNAPSHOT_MAX_PAGE_SIZE = 100

export const HOST_PAGE_SNAPSHOT_MAX_CRITICAL_BUTTONS = 12

export const HOST_PAGE_SNAPSHOT_PAGE_SAMPLE_COUNT = 3

export const HOST_PAGE_SNAPSHOT_MAX_CONTENT_CHARS = 24_000

export const HOST_PAGE_SNAPSHOT_MAX_STRING_CHARS = 240

export const HOST_PAGE_SNAPSHOT_PAGE_STRING_CHARS = 120

export const HOST_PAGE_SNAPSHOT_MAX_ARRAY_ITEMS = 4

export const HOST_PAGE_READABLE_CONTENT_MAX_BLOCKS = 16

export const HOST_PAGE_READABLE_CONTENT_MAX_OUTLINE_BLOCKS = 120

export const HOST_PAGE_READABLE_CONTENT_MAX_SUGGESTED_READS = 12

export const HOST_PAGE_READABLE_CONTENT_MAX_ITEMS = 4

export const HOST_PAGE_READABLE_CONTENT_MAX_ROWS = 2

export const HOST_PAGE_READABLE_CONTENT_STRING_CHARS = 80

const HOST_PAGE_AUTOMATION_TOOL_NAMES = [
    HOST_PAGE_SNAPSHOT_TOOL_NAME,
    HOST_PAGE_READ_TOOL_NAME,
    'host_page_click',
    'host_page_fill',
    'host_page_press',
    'host_page_select',
    'host_page_scroll',
    'host_page_navigate',
    'host_page_hover',
    'host_page_focus',
    'host_page_pointer',
    'host_page_screenshot',
    'host_page_wait_for'
] as const

export const HOST_PAGE_TOOL_DISPLAY_MESSAGES = {
    host_page_snapshot: {
        en_US: 'Inspect the page',
        zh_Hans: '查看页面'
    },
    host_page_read: {
        en_US: 'Read page content',
        zh_Hans: '读取页面正文'
    },
    host_page_click: {
        en_US: 'Click the page',
        zh_Hans: '点击页面'
    },
    host_page_fill: {
        en_US: 'Fill a field',
        zh_Hans: '填写字段'
    },
    host_page_press: {
        en_US: 'Press a key',
        zh_Hans: '按下按键'
    },
    host_page_select: {
        en_US: 'Select an option',
        zh_Hans: '选择选项'
    },
    host_page_scroll: {
        en_US: 'Scroll the page',
        zh_Hans: '滚动页面'
    },
    host_page_navigate: {
        en_US: 'Navigate the page',
        zh_Hans: '跳转页面'
    },
    host_page_hover: {
        en_US: 'Hover over an element',
        zh_Hans: '悬停到元素'
    },
    host_page_focus: {
        en_US: 'Focus an element',
        zh_Hans: '聚焦元素'
    },
    host_page_pointer: {
        en_US: 'Operate the page by coordinates',
        zh_Hans: '通过坐标操作页面'
    },
    host_page_screenshot: {
        en_US: 'Capture a page screenshot',
        zh_Hans: '截取页面截图'
    },
    host_page_wait_for: {
        en_US: 'Wait for a page state',
        zh_Hans: '等待页面状态'
    },
    [HOST_PAGE_WAIT_TOOL_NAME]: {
        en_US: 'Wait for the page',
        zh_Hans: '等待页面'
    }
} as const

export const configSchema = z.object({
    allowNavigation: z.boolean().default(true)
})

export type BrowserAutomationMiddlewareConfig = InferInteropZodInput<typeof configSchema>

export type ClientToolDefinition = NonNullable<ClientToolMiddlewareConfig['clientTools']>[number]

export type ReadyToolCallSet = {
    toolCalls: NonNullable<AIMessage['tool_calls']>
    toolMessagesById: Map<string, ToolMessage>
}

export type HostPageScreenshotMimeType = (typeof HOST_PAGE_SCREENSHOT_ALLOWED_MIME_TYPES)[number]

export type HostPageViewportSize = {
    width: number
    height: number
}

export type HostPageScrollOffset = {
    x: number
    y: number
}

export type JsonObject = {
    [key: string]: unknown
}

export type HostPageSnapshotPaginationRequest = {
    page: number
    pageSize: number
    snapshotId?: string
    pageStateId?: string
    includeIndex: boolean
    hasPaginationInput: boolean
}

export type HostPageSnapshotPaginationOptions = HostPageSnapshotPaginationRequest & {
    snapshotId: string
    warning?: string
}

export type IndexedSnapshotElement = {
    index: number
    element: unknown
}

export type HostPageScreenshotAttachment = {
    toolCallId: string
    mimeType: HostPageScreenshotMimeType
    dataUrl: string
    dataLength: number
    viewport?: HostPageViewportSize
    imageSize?: HostPageViewportSize
    devicePixelRatio?: number
    scroll?: HostPageScrollOffset
    coordinateSpace?: 'viewport-css-px'
}

export type HostPageReadRequest = {
    maxChars: number
}

const BROWSER_AUTOMATION_USAGE_GUIDANCE =
    'For complex enterprise/SAP/Fiori/iframe pages, avoid looping host_page_snapshot and host_page_click. First inspect one rich snapshot. When capabilities.targetingVersion is 2, every target action must carry that snapshot pageStateId and the target documentRef, use exactly one locator family, and take a fresh snapshot after requiresFreshSnapshot=true or any stale_page_state/stale_target rejection. Only outcome=verified proves the requested business result; executed_unverified proves only that input was dispatched. Use expectation when the business result is observable. Coordinates are allowed only through host_page_pointer with pageStateId, documentRef, coordinateSpace, exact targetText, and optional targetRole/targetContext disambiguation. Legacy clients without targetingVersion=2 remain available, but their actions are unverified. First fill known form fields with host_page_fill, press F8/Enter or click the Execute/Search button once, and wait with host_page_wait_for or host_page_wait.'

export const hostPageWaitToolSchema = z.object({
    seconds: z
        .number()
        .min(HOST_PAGE_WAIT_MIN_SECONDS, `Wait duration must be at least ${HOST_PAGE_WAIT_MIN_SECONDS} seconds.`)
        .max(HOST_PAGE_WAIT_MAX_SECONDS, `Wait duration must be at most ${HOST_PAGE_WAIT_MAX_SECONDS} seconds.`)
        .describe(
            `Seconds to wait before returning. Minimum ${HOST_PAGE_WAIT_MIN_SECONDS}, maximum ${HOST_PAGE_WAIT_MAX_SECONDS}.`
        )
})

export type HostPageWaitInput = z.infer<typeof hostPageWaitToolSchema>

const TARGET_PROPERTIES = {
    pageStateId: {
        type: 'string',
        description: 'Opaque page state id from the latest v2 host_page_snapshot. Required for v2 target actions.'
    },
    documentRef: {
        type: 'string',
        description: 'Document scope from the same v2 host_page_snapshot. Required for v2 target actions.'
    },
    ref: {
        type: 'string',
        description: 'Element ref from the latest host_page_snapshot result.'
    },
    axRef: {
        type: 'string',
        description: 'Accessibility-tree ref from the latest host_page_snapshot result.'
    },
    selector: {
        type: 'string',
        description: 'CSS selector fallback when no ref is available.'
    },
    role: {
        type: 'string',
        description: 'Accessible role fallback, such as button, link, textbox, checkbox, or combobox.'
    },
    name: {
        type: 'string',
        description: 'Accessible name fallback. Prefer exact user-visible labels from host_page_snapshot.'
    },
    text: {
        type: 'string',
        description: 'Visible text fallback when role/name is not enough.'
    },
    testId: {
        type: 'string',
        description: 'data-testid, data-test-id, or data-qa fallback.'
    }
}

const SCROLL_POSITION_PROPERTIES = {
    x: {
        type: 'number',
        description: 'Absolute horizontal scroll position.'
    },
    y: {
        type: 'number',
        description: 'Absolute vertical scroll position.'
    }
}

const OBSERVATION_SCOPE_PROPERTIES = {
    documentScope: {
        type: 'string',
        enum: ['same_document', 'current_top'],
        description: 'Observe the original scoped document or the current top document after navigation.'
    },
    documentRef: {
        type: 'string',
        description: 'Required when documentScope is same_document.'
    }
}

const OBSERVATION_TARGET_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    properties: {
        ...OBSERVATION_SCOPE_PROPERTIES,
        kind: {
            type: 'string',
            enum: ['test_id', 'selector', 'semantic']
        },
        testId: { type: 'string' },
        selector: { type: 'string' },
        match: {
            type: 'string',
            enum: ['exact']
        },
        identity: {
            type: 'object',
            additionalProperties: false,
            properties: {
                role: { type: 'string' },
                name: { type: 'string' },
                text: { type: 'string' }
            },
            required: ['role']
        }
    },
    required: ['documentScope', 'kind']
}

const ACTION_EXPECTATION_PROPERTY = {
    expectation: {
        type: 'object',
        additionalProperties: false,
        properties: {
            type: {
                type: 'string',
                enum: [
                    'field_contains',
                    'checked_equals',
                    'element_visible',
                    'element_hidden',
                    'url_matches',
                    'text_visible'
                ]
            },
            target: OBSERVATION_TARGET_SCHEMA,
            scope: {
                type: 'object',
                additionalProperties: false,
                properties: OBSERVATION_SCOPE_PROPERTIES,
                required: ['documentScope']
            },
            mode: {
                type: 'string',
                enum: ['exact', 'prefix']
            },
            value: {
                type: ['string', 'boolean'],
                description: 'Expected text, URL, field substring, or checked state, depending on expectation type.'
            }
        },
        required: ['type']
    }
}

function stringifySchema(schema: object): string {
    return JSON.stringify(schema)
}

function createTargetSchema(properties: object = {}, required: string[] = []) {
    return stringifySchema({
        type: 'object',
        additionalProperties: false,
        properties: {
            ...TARGET_PROPERTIES,
            ...properties
        },
        required
    })
}

export const CLIENT_TOOLS: ClientToolDefinition[] = [
    {
        name: 'host_page_snapshot',
        description: `Capture a rich host page snapshot including URL, title, viewport, scroll, pageStateId, document scopes, actionable DOM elements, readable page content summaries, accessibility summaries, layout hit-test details, and automation capabilities. For targetingVersion=2, copy pageStateId and the element documentRef into every target action. Use readableContent blocks and outline to understand page text; follow suggestedReads with host_page_read when content is previewed or truncated. For large snapshots, inspect _xpertPagination, pages, and criticalElements. When requesting another page, send both _xpertPagination.snapshotId and pageStateId with includeIndex=false so the browser returns the same ref state; never silently accept a new page state under the old pagination id. If a click fails with target_occluded, dismiss or move the overlay or take a screenshot before using strict host_page_pointer coordinates. ${BROWSER_AUTOMATION_USAGE_GUIDANCE}`,
        schema: stringifySchema({
            type: 'object',
            additionalProperties: false,
            properties: {
                mode: {
                    type: 'string',
                    enum: ['fast', 'rich', 'vision'],
                    description:
                        'Snapshot detail level. Use rich by default; use vision only when a screenshot is needed.'
                },
                maxElements: {
                    type: 'number',
                    minimum: 1,
                    maximum: 300,
                    description: 'Maximum actionable elements to return.'
                },
                page: {
                    type: 'number',
                    minimum: 1,
                    description: '1-based snapshot element page to return.'
                },
                pageSize: {
                    type: 'number',
                    minimum: 1,
                    maximum: HOST_PAGE_SNAPSHOT_MAX_PAGE_SIZE,
                    description: `Elements per snapshot page. Defaults to ${HOST_PAGE_SNAPSHOT_DEFAULT_PAGE_SIZE}.`
                },
                snapshotId: {
                    type: 'string',
                    description: 'Snapshot id from a previous host_page_snapshot response when requesting another page.'
                },
                pageStateId: {
                    type: 'string',
                    description:
                        'Browser pageStateId from the same snapshot. Send it together with snapshotId for v2 pagination.'
                },
                includeIndex: {
                    type: 'boolean',
                    description:
                        'Include pagination summaries and critical element index. Defaults to true for initial snapshots and false for page requests.'
                },
                includeScreenshot: {
                    type: 'boolean',
                    description: 'Include visual screenshot data when the client supports screenshots.'
                },
                includeNetwork: {
                    type: 'boolean',
                    description: 'Include recent network/lifecycle state when available.'
                },
                includeConsole: {
                    type: 'boolean',
                    description: 'Include recent console/runtime errors when available.'
                }
            }
        })
    },
    {
        name: HOST_PAGE_READ_TOOL_NAME,
        description:
            'Read structured visible page content from the host page. Use this after host_page_snapshot when readableContent previews show that page text, list items, table rows, product details, reviews, Q&A, or long body copy is missing, truncated, or needs exact wording. Prefer blockId from readableContent.readHint or readableContent.suggestedReads; use query only when the block is unknown. Results are paginated and bounded by maxChars.',
        schema: stringifySchema({
            type: 'object',
            additionalProperties: false,
            properties: {
                blockId: {
                    type: 'string',
                    description:
                        'Readable content block id from host_page_snapshot readableContent.readHint.args.blockId.'
                },
                scope: {
                    type: 'string',
                    enum: ['visible'],
                    description: 'Visible content scope. Use blockId when a specific readable block is known.'
                },
                query: {
                    type: 'string',
                    description: 'Optional text query for finding relevant readable blocks when no blockId is known.'
                },
                page: {
                    type: 'number',
                    minimum: 1,
                    description: '1-based content page to return.'
                },
                pageSize: {
                    type: 'number',
                    minimum: 1,
                    maximum: 100,
                    description: 'Readable fields, items, rows, or blocks per page.'
                },
                maxChars: {
                    type: 'number',
                    minimum: 500,
                    maximum: 12000,
                    description: 'Approximate maximum serialized characters the client should return.'
                }
            }
        })
    },
    {
        name: 'host_page_click',
        description: `Click the host page using one target locator family. V2 click does not accept coordinates; use host_page_pointer for strict coordinates. ${BROWSER_AUTOMATION_USAGE_GUIDANCE}`,
        schema: createTargetSchema(
            {
                ...ACTION_EXPECTATION_PROPERTY,
                strategy: {
                    type: 'string',
                    enum: ['auto', 'dom', 'cdp_mouse', 'deepest_point', 'ancestor_actionable', 'label_control'],
                    description: 'Click strategy. Use auto unless a specific fallback is needed.'
                },
                button: {
                    type: 'string',
                    enum: ['left', 'middle', 'right'],
                    description: 'Mouse button to click.'
                },
                clickCount: {
                    type: 'number',
                    minimum: 1,
                    maximum: 3,
                    description: 'Number of clicks.'
                },
                message: {
                    type: 'string',
                    description:
                        'Concise natural-language description of the intended click target, shown as the ChatKit tool-call row label. For example: "Click the top Execute toolbar button".'
                }
            },
            ['message']
        )
    },
    {
        name: 'host_page_fill',
        description:
            'Fill a text input, textarea, or contenteditable element on the host page. Prefer this over clicking when the task is to enter filter/query values in forms, including SAP/Fiori selection screens.',
        schema: createTargetSchema(
            {
                ...ACTION_EXPECTATION_PROPERTY,
                value: {
                    type: 'string',
                    description: 'Text to fill into the target element.'
                },
                message: {
                    type: 'string',
                    description:
                        'Concise natural-language description of the intended fill target and value, shown as the ChatKit tool-call row label. For example: "Fill the Material field with 100000".'
                }
            },
            ['value', 'message']
        )
    },
    {
        name: 'host_page_press',
        description:
            'Press a keyboard key on the host page, optionally focused on a target element. Use Enter to submit SAP/search forms after filling fields when the page supports keyboard execution. The browser extension uses CDP keyboard input when available.',
        schema: createTargetSchema(
            {
                ...ACTION_EXPECTATION_PROPERTY,
                key: {
                    type: 'string',
                    description: 'Keyboard key value, such as Enter, Escape, Tab, or a single character.'
                }
            },
            ['key']
        )
    },
    {
        name: 'host_page_select',
        description:
            'Select one or more values in a select element on the host page. Use a one-item values array for single-select.',
        schema: stringifySchema({
            type: 'object',
            additionalProperties: false,
            properties: {
                ...TARGET_PROPERTIES,
                ...ACTION_EXPECTATION_PROPERTY,
                values: {
                    type: 'array',
                    items: {
                        type: 'string'
                    },
                    description: 'Option value(s) to select. Use a one-item array for single-select.'
                }
            },
            required: ['values']
        })
    },
    {
        name: 'host_page_scroll',
        description:
            'Scroll the host page or a scrollable target element. Use deltaX/deltaY for relative scroll, or x/y for absolute scroll positions. The browser extension uses CDP mouse wheel for page-level relative scroll when available.',
        schema: stringifySchema({
            type: 'object',
            additionalProperties: false,
            properties: {
                ...TARGET_PROPERTIES,
                ...SCROLL_POSITION_PROPERTIES,
                ...ACTION_EXPECTATION_PROPERTY,
                deltaX: {
                    type: 'number',
                    description: 'Relative horizontal scroll delta.'
                },
                deltaY: {
                    type: 'number',
                    description: 'Relative vertical scroll delta.'
                }
            }
        })
    },
    {
        name: 'host_page_navigate',
        description: 'Navigate the host page to an HTTP(S) URL.',
        schema: stringifySchema({
            type: 'object',
            additionalProperties: false,
            properties: {
                pageStateId: TARGET_PROPERTIES.pageStateId,
                documentRef: TARGET_PROPERTIES.documentRef,
                ...ACTION_EXPECTATION_PROPERTY,
                url: {
                    type: 'string',
                    description: 'Destination HTTP(S) URL. Relative URLs resolve against the current page URL.'
                }
            },
            required: ['url']
        })
    },
    {
        name: 'host_page_hover',
        description:
            'Move the pointer over a host page target by ref, axRef, exact semantic target, testId, or selector.',
        schema: createTargetSchema()
    },
    {
        name: 'host_page_focus',
        description: 'Focus a host page target by ref, axRef, exact semantic target, testId, or selector.',
        schema: createTargetSchema()
    },
    {
        name: 'host_page_pointer',
        description:
            'Dispatch low-level pointer actions. V2 coordinate clicks require pageStateId, documentRef, coordinateSpace, exact targetText, and unique target identity; use targetRole or targetContext when targetText appears in multiple actionable regions.',
        schema: createTargetSchema(
            {
                ...ACTION_EXPECTATION_PROPERTY,
                x: {
                    type: 'number',
                    description: 'Target tab viewport x coordinate.'
                },
                y: {
                    type: 'number',
                    description: 'Target tab viewport y coordinate.'
                },
                coordinateSpace: {
                    type: 'string',
                    enum: ['viewport-css-px', 'viewport_normalized'],
                    description: 'Coordinate system used by x and y.'
                },
                targetText: {
                    type: 'string',
                    description: 'Exact normalized text or accessible name expected at the coordinate.'
                },
                targetRole: {
                    type: 'string',
                    description: 'Optional exact role used to disambiguate repeated targetText.'
                },
                targetContext: {
                    type: 'string',
                    description: 'Optional nearby context used to disambiguate repeated targetText.'
                },
                action: {
                    type: 'string',
                    enum: ['move', 'down', 'up', 'click'],
                    description: 'Pointer action to perform.'
                },
                toX: {
                    type: 'number',
                    description: 'Destination viewport x coordinate for future drag-style clients.'
                },
                toY: {
                    type: 'number',
                    description: 'Destination viewport y coordinate for future drag-style clients.'
                },
                button: {
                    type: 'string',
                    enum: ['left', 'middle', 'right'],
                    description: 'Mouse button to use.'
                },
                clickCount: {
                    type: 'number',
                    minimum: 1,
                    maximum: 3,
                    description: 'Number of clicks for action=click.'
                },
                message: {
                    type: 'string',
                    description:
                        'Concise natural-language description of the intended visual target, shown as the ChatKit tool-call row label. For example: "Click the bottom Execute button".'
                }
            },
            ['message']
        )
    },
    {
        name: 'host_page_screenshot',
        description:
            'Capture a screenshot of the current host page when the browser client supports screenshots. Use when DOM/accessibility snapshot is insufficient, fields have weak labels, the page is inside SAP/Fiori/iframe UI, or one DOM/ref click did not change the page. The screenshot is attached as image content in the next model step; use its coordinate metadata to call host_page_pointer.',
        schema: stringifySchema({
            type: 'object',
            additionalProperties: false,
            properties: {
                format: {
                    type: 'string',
                    enum: ['jpeg', 'png'],
                    description: 'Screenshot image format.'
                },
                quality: {
                    type: 'number',
                    minimum: 1,
                    maximum: 100,
                    description: 'JPEG quality from 1 to 100.'
                }
            }
        })
    },
    {
        name: 'host_page_wait_for',
        description:
            'Wait on the client until a host page target becomes attached, visible, hidden, or detached. Use after navigation, animation, or SPA updates.',
        schema: createTargetSchema({
            state: {
                type: 'string',
                enum: ['attached', 'visible', 'hidden', 'detached'],
                description: 'Target state to wait for.'
            },
            timeoutSeconds: {
                type: 'number',
                minimum: 0,
                maximum: 60,
                description: 'Maximum client-side wait duration in seconds.'
            }
        })
    }
]

export const BROWSER_AUTOMATION_CLIENT_TOOLS = CLIENT_TOOLS

export const HOST_PAGE_AUTOMATION_CLIENT_TOOL_NAMES = HOST_PAGE_AUTOMATION_TOOL_NAMES

export const BROWSER_AUTOMATION_TOOL_NAMES = [
    ...HOST_PAGE_AUTOMATION_CLIENT_TOOL_NAMES,
    HOST_PAGE_WAIT_TOOL_NAME
] as const
