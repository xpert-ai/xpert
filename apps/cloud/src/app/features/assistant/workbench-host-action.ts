import type { XpertViewRuntimeScopeInput } from '@xpert-ai/contracts'
import { firstValueFrom } from 'rxjs'
import { z } from 'zod'
import type { ViewExtensionApiService } from '../../@core/services/view-extension-api.service'

const envelope = z.union([
  z.object({ clipboard: z.string().max(16384) }).strict(),
  z.object({ input: z.record(z.string(), z.unknown()) }).strict()
])
// Only a trusted provider's signed-in response may request these effects. Never echo the
// provider envelope, clipboard value, downloaded bytes or a local path to a view.
const effect = z.discriminatedUnion('effect', [
  z.object({ effect: z.literal('result'), value: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ effect: z.literal('clipboard'), text: z.string().min(1).max(16384) }).strict(),
  z.object({ effect: z.literal('open'), url: z.string().min(1) }).strict(),
  z
    .object({
      effect: z.literal('download'),
      filename: z.string().regex(/^[\w-]{1,160}\.yaml$/),
      content: z.string().min(1)
    })
    .strict()
])

export function createWorkbenchHostAction(views: Pick<ViewExtensionApiService, 'executeAction'>, document: Document) {
  return async (
    hostId: string,
    viewKey: string,
    runtimeScope: XpertViewRuntimeScopeInput,
    payload: unknown,
    active: () => boolean
  ) => {
    const browser = document.defaultView
    const request = envelope.safeParse(payload)
    if (!request.success || !browser || !active()) return { success: false, code: 'invalid' }
    try {
      if ('clipboard' in request.data) {
        await browser.navigator.clipboard.writeText(request.data.clipboard)
        return { saved: true }
      }
      if (!('input' in request.data)) return { success: false, code: 'invalid' }
      const result = await firstValueFrom(
        views.executeAction('agent', hostId, viewKey, 'hostAction', { input: request.data.input }, runtimeScope)
      )
      if (!active()) return { success: false, code: 'stale_context' }
      if (!result.success) return { success: false, code: result.failure?.code ?? 'failed' }
      const item = effect.parse(result.data)
      switch (item.effect) {
        case 'result':
          return item.value
        case 'clipboard':
          await browser.navigator.clipboard.writeText(item.text)
          break
        case 'open': {
          const url = new URL(item.url, browser.location.origin)
          if (
            !['https:', 'http:'].includes(url.protocol) ||
            url.username ||
            url.password ||
            (url.origin !== browser.location.origin && url.origin !== 'https://docs.xpertai.cn')
          )
            return { success: false, code: 'forbidden' }
          browser.open(url.href, '_blank', 'noopener,noreferrer')
          break
        }
        case 'download': {
          const a = document.createElement('a')
          a.href = URL.createObjectURL(new Blob([item.content], { type: 'application/yaml' }))
          a.download = item.filename
          a.click()
          browser.setTimeout(() => URL.revokeObjectURL(a.href), 30000)
          break
        }
      }
      return { saved: true }
    } catch {
      return { success: false, code: 'failed' }
    }
  }
}
