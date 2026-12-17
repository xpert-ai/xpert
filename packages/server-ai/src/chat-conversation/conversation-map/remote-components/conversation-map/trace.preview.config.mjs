import base from './growth.preview.config.mjs'

// Synthetic host only. This config never enters the served View.
const { execution, conversation } = base.state
const { conversationId, threadId, messageId } = execution
const start = Date.parse('2026-12-15T04:00:00Z')
const lane = (id, title, parentId, duration) => ({
    id,
    parentId,
    executionId: id,
    title,
    primary: !parentId,
    elapsedMs: duration * 1000,
    spawnStepId: parentId ? 'spawn-' + id : undefined,
    status: 'success'
})
const timings = [
    { id: 'assistant', start, end: start + 18000 },
    { id: 'inventory', start: start + 1500, end: start + 7500 },
    { id: 'demand', start: start + 2000, end: start + 14000 }
]
const events = []
function event(id, name, kind, executionId, phase, t, facts, extra = {}) {
    events.push({ id, name, kind, executionId, phase, at: start + t * 1000, facts, segment: 'demo-segment', ...extra })
}
event('g', '调度助理', 'graph', 'assistant', 'start', 0)
event('stock', '库存查询', 'tool', 'inventory', 'start', 2.5, { sku: 'A17' })
event('first', '预测 API · 首次', 'tool', 'demand', 'start', 3, { sku: 'A17', timeout_ms: 4000 }, { step: 2 })
event('first', '预测 API · 首次', 'tool', 'demand', 'error', 7, undefined, { error: 'TimeoutError', step: 2 })
event('stock', '库存查询', 'tool', 'inventory', 'success', 7.5, { available: 86 })
event('retry', '预测 API · 重试', 'tool', 'demand', 'start', 8, { sku: 'A17', timeout_ms: 6000 }, { step: 2 })
event('retry', '预测 API · 重试', 'tool', 'demand', 'success', 11, { forecast: 120 }, { step: 2 })
event(
    'join',
    '汇总建议',
    'node',
    'assistant',
    'start',
    13.75,
    { sku: 'A17', available: 86 },
    { step: 3, triggers: ['库存核对', '需求预测'] }
)
event(
    'join',
    '汇总建议',
    'node',
    'assistant',
    'success',
    14,
    { sku: 'A17', available: 86, forecast: 120, reorder_qty: 34 },
    { step: 3 }
)
event('answer', '生成回答', 'model', 'assistant', 'start', 14.1, { messages: 4 })
event('answer', '生成回答', 'model', 'assistant', 'first', 14.4)
event('answer', '生成回答', 'model', 'assistant', 'success', 18, { characters: 46 }, { tokens: 540 })
event('g', '调度助理', 'graph', 'assistant', 'success', 18)
const graph = {
    ...execution,
    title: 'A17 补货建议',
    coverage: [],
    steps: [],
    episodes: [],
    lanes: [
        lane('assistant', '调度助理', null, 18),
        lane('inventory', '库存核对', 'assistant', 6),
        lane('demand', '需求预测', 'assistant', 12)
    ]
}
const preferences = {
    ...base.state.preferences,
    trailMessageId: messageId,
    trailThreadId: threadId,
    trailPanel: 'activity',
    trailPresentation: process.env.TRAIL_PREVIEW_PRESENTATION === 'collaboration' ? 'collaboration' : 'tree'
}
const live = process.env.TRAIL_PREVIEW_SCENARIO === 'stream'
const fixtureTime = (state) => (live ? Math.min(18, (Date.now() - (state.started ??= Date.now())) / 1000 + 3) : 18)
export default {
    ...base,
    title: '对话脉络 · 执行调试（模拟数据）',
    hostContext: { ...base.hostContext, initialQuery: { parameters: preferences } },
    state: { ...base.state, preferences, conversation: { ...conversation, title: 'A17 补货建议 · 模拟数据' } },
    async handleRequest(message, context) {
        const p = message.query?.parameters ?? {}
        const result = (item) => ({ data: { item } })
        const now = context.state.demoTime ?? fixtureTime(context.state)
        if (message.type === 'executeAction' && message.input?.type === 'traceCapture') {
            context.state.armed = message.input.enabled
            return { data: { success: true, data: { armed: context.state.armed } } }
        }
        if (p.operation === 'runningThreads') return result([{ conversationId, threadId }])
        if (p.operation === 'trailTarget')
            return result({ threadId, messageId, access: true, armed: !!context.state.armed, waiting: false })
        if (p.operation === 'trail' && p.messageId)
            return result({
                ...graph,
                live: now < 18,
                lanes: graph.lanes.map((item, i) =>
                    timings[i].end > start + now * 1000 ? { ...item, status: 'running', elapsedMs: undefined } : item
                )
            })
        if (p.operation?.startsWith('trace')) {
            const timeline = events.filter((e) => e.at <= start + now * 1000)
            const rows = p.indices
                ? p.indices.map((i) => timeline[i]).filter(Boolean)
                : timeline.slice(p.cursor ?? 0).map(({ facts, ...event }) => event)
            return result({
                access: true,
                armed: !!context.state.armed,
                events: rows,
                timings: timings.map((t) => ({ ...t, end: t.end <= start + now * 1000 ? t.end : undefined })),
                gap: false,
                more: false,
                cursor: timeline.length
            })
        }
        return base.handleRequest(message, context)
    }
}
