import type { TChatApp } from '@xpert-ai/contracts'

/** The dialog updates channel objects immutably. Never replay settings from another window. */
export function chatAppChanges(before: TChatApp | undefined, after: TChatApp): Partial<TChatApp> {
  return {
    ...(after.public !== before?.public && { public: after.public }),
    ...(after.publicWorkbenchOnly !== before?.publicWorkbenchOnly && {
      publicWorkbenchOnly: after.publicWorkbenchOnly
    }),
    ...(after.channels !== before?.channels && { channels: after.channels })
  }
}
