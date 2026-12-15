import { computed, linkedSignal } from '@angular/core'
import type { McpToolVersion, XpertToolsetService } from '@cloud/app/@core/services/xpert-toolset.service'
import { type IXpertToolset, XpertToolsetCategoryEnum } from '@xpert-ai/contracts'
import { derivedAsync } from 'ngxtension/derived-async'
import { catchError, map, of, startWith } from 'rxjs'

/** Raw toolsets include offline and opt-in tools. Don't offer them as defaults before the local policy loads. */
export function mcpToolVersion(api: XpertToolsetService, source: () => IXpertToolset | null | undefined) {
  const target = computed(() => {
    const item = source()
    return item?.category === XpertToolsetCategoryEnum.MCP && !item.options?.pluginManaged ? item : null
  })
  const response = derivedAsync(() => {
    const item = target()
    if (!item) return of(undefined)
    return api.mcpToolVersion(item).pipe(
      map((state) => ({ item, state })),
      catchError(() => of({ item, state: null })),
      startWith(undefined)
    )
  })
  const state = linkedSignal<McpToolVersion | null | undefined>(() => {
    const result = response()
    return result && result.item === target() ? result.state : undefined
  })
  return { state, required: computed(() => !!target()), ready: computed(() => !target() || !!state()) }
}
