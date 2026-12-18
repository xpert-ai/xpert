import { Dialog } from '@angular/cdk/dialog'
import { DestroyRef, inject, provideEnvironmentInitializer } from '@angular/core'
import { firstValueFrom } from 'rxjs'
import { z } from 'zod/v3'
import { Store } from '../../@core/state/store.service'
import { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'
import type { EventSubscriptionDialogData } from '../../@shared/view-extension/subscription-dialog.component'

const command = 'event-subscription.open'
const request = z
  .object({
    adapter: z.string().trim().min(1).max(200),
    sourceBindingRef: z.string().min(1).max(256),
    group: z.boolean(),
    label: z.string().trim().min(1).max(400)
  })
  .strict()

export function provideEventSubscriptionCommand() {
  return provideEnvironmentInitializer(() => {
    const dialog = inject(Dialog)
    const store = inject(Store)
    const unregister = inject(ViewClientCommandRegistry).register(command, async (payload, ctx) => {
      const parsed = request.safeParse(payload)
      const plugin = ctx.manifest.source?.plugin
      const user = store.user?.id
      const org = store.organizationId
      const isCurrent = () => !!user && !!org && user === store.user?.id && org === store.organizationId
      if (
        !parsed.success ||
        !isCurrent() ||
        !plugin ||
        ctx.hostType !== 'agent' ||
        !ctx.hostId ||
        ctx.manifest.hostType !== ctx.hostType ||
        ctx.manifest.key !== ctx.viewKey ||
        ctx.manifest.visible === false ||
        !ctx.manifest.clientCommands?.some((c) => c.key === command)
      ) {
        return { success: false, code: 'forbidden' }
      }
      const data: EventSubscriptionDialogData = {
        target: {
          adapter: parsed.data.adapter,
          group: parsed.data.group,
          sourceBindingRef: parsed.data.sourceBindingRef,
          label: parsed.data.label,
          plugin,
          assistant: ctx.hostId,
          groupId: ctx.runtimeScope?.groupId ?? undefined,
          project: ctx.runtimeScope?.projectId ?? undefined
        },
        isCurrent
      }
      const { SubscriptionDialog } = await import('../../@shared/view-extension/subscription-dialog.component')
      if (!isCurrent()) return { success: false }
      const ref = dialog.open<boolean>(SubscriptionDialog, {
        data,
        autoFocus: 'first-heading',
        panelClass: 'xp-overlay-pane-dialog',
        backdropClass: 'backdrop-blur-xs-black'
      })
      const confirmed = await firstValueFrom(ref.closed)
      return { success: confirmed === true && isCurrent() }
    })
    inject(DestroyRef).onDestroy(unregister)
  })
}
