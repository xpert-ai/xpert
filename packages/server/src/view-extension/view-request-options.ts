import { XPERT_VIEW_CONVERSATION_ID_HEADER, XPERT_VIEW_PROJECT_ID_HEADER } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import type { ViewHostResolutionOptions } from './host-definition.interface'

function header(value: string | string[] | undefined) {
	const first = Array.isArray(value) ? value[0] : value
	return first?.trim() || null
}

/** Runtime selectors are untrusted input. A scope already resolved by the caller takes precedence. */
export function viewRequestOptions(options?: ViewHostResolutionOptions): ViewHostResolutionOptions | undefined {
	if (options?.runtimeScope) return options
	const headers = RequestContext.currentRequest()?.headers
	const projectId = header(headers?.[XPERT_VIEW_PROJECT_ID_HEADER])
	const conversationId = header(headers?.[XPERT_VIEW_CONVERSATION_ID_HEADER])
	if (!projectId && !conversationId) return options
	return { ...options, runtimeScope: { projectId, conversationId } }
}
