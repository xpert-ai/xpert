import { emitResourceCard, RequestContext } from '@xpert-ai/plugin-sdk'
import type { RunnableConfig } from '@langchain/core/runnables'
import { z } from 'zod'

import { destination, receipt, receiptCard } from './receipt.provider'
const committed = z.object({
    assistantId: z.string().uuid(),
    title: z.string().nullish(),
    revision: z.string(),
    outcome: z.string()
})

/**
 * Emit a Workbench card when the result identifies a resource. Preserve the tool result even if card delivery fails.
 */
export async function present<T>(promise: Promise<T>, config: RunnableConfig) {
    const result = await promise
    const parsed = committed.safeParse(result)
    if (!parsed.success) {
        const pending = receipt.safeParse(result)
        if (pending.success) await emitResourceCard(receiptCard(pending.data), config).catch(() => undefined)
        return result
    }
    const { assistantId, title, outcome, revision } = parsed.data
    const zh = RequestContext.getLanguageCode()?.startsWith('zh')
    const status =
        outcome === 'ready' ? (zh ? '已发布' : 'Published') : outcome === 'draft' ? (zh ? '草稿' : 'Draft') : outcome
    // Stable business identity updates a card on replay. A failed display never retries the installation.
    await emitResourceCard(
        {
            resource: { namespace: 'platform.assistant-creation', type: 'assistant', id: assistantId },
            title: title || (zh ? '专家设置' : 'Assistant settings'),
            description: status + (zh ? ' · 查看编排' : ' · View orchestration'),
            open: {
                target: 'workbench.view',
                viewKey: destination,
                selectionId: assistantId,
                parameters: { section: 'orchestration', targetAssistantId: assistantId, revision }
            }
        },
        config
    ).catch(() => undefined)
    return result
}
