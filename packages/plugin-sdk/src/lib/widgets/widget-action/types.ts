export interface WidgetActionContext {
  threadId: string
  messageId: string
  widgetId: string
  /** Untrusted form values supplied by the caller. */
  fields: Record<string, unknown>
}

export interface IWidgetActionHandler {
  /** Receipt-backed widgets require the handler to verify the authoritative offer before performing any mutation. */
  readonly widgetSource?: 'message' | 'receipt'
  /** The handler enforces business permissions and validates the submitted fields. */
  execute(context: WidgetActionContext): Promise<{
    /** Scope of server-owned state invalidated by this action. Omission leaves the current view intact. */
    refresh?: /** The action affects conversation state beyond the originating Widget. */
      | 'thread'
      /** Only the originating Widget is invalidated. All other message content remains valid. */
      | 'widget'
  }>
}

export interface IWidgetActionProvider {
  /** Local names contain only letters, digits, underscores or hyphens and are scoped to this provider. */
  readonly actions: Readonly<Record<string, IWidgetActionHandler>>
}
