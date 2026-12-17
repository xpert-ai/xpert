import { Injectable, InjectionToken, Signal, signal } from '@angular/core'
import type { BosiConversationScope } from '@xpert-ai/contracts'

export const BOSI_CONVERSATION_SCOPE = new InjectionToken<Signal<BosiConversationScope>>('Bosi conversation scope')

export function bosiConversationScope(url: string): BosiConversationScope | null {
  const path = url.split(/[?#]/)[0].replace(/\/$/, '')
  if (path === '/chat/bosi/c' || path.startsWith('/chat/bosi/c/')) return 'task'
  if (path === '/chat/bosi/assistant' || path.startsWith('/chat/bosi/assistant/') || path === '/chat/bosi/settings')
    return 'assistant'
  return null
}

export function bosiConversationPath(scope: BosiConversationScope, threadId?: string | null) {
  const base = scope === 'assistant' ? '/chat/bosi/assistant' : '/chat/bosi/c'
  return threadId ? `${base}/${encodeURIComponent(threadId)}` : base
}

export function bosiScopedThreadId(url: string, scope: BosiConversationScope): string | null {
  const path = url.split(/[?#]/)[0]
  const prefix = `${bosiConversationPath(scope)}/`
  if (!path.startsWith(prefix)) return null
  try {
    return decodeURIComponent(path.slice(prefix.length)) || null
  } catch {
    return null
  }
}

// Bosi thread URLs do not carry the Project id. Only the active pane can supply it.
@Injectable({ providedIn: 'root' })
export class BosiActiveThread {
  readonly current = signal<{
    assistantId: string
    threadId: string
    projectId: string | null
  } | null>(null)
}
