import { DestroyRef, inject } from '@angular/core'
import { IDataSource, PermissionsEnum } from '@xpert-ai/contracts'
import { DialogRef, Dialog } from '@angular/cdk/dialog'
import { firstValueFrom, merge } from 'rxjs'
import { Store } from '../../@core/state/store.service'
import { DataSourceTypesService } from '../../@core/state/data-source-types.service'
import { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'
import type { XpDataSourceCreationComponent } from '../setting/data-sources/creation/creation.component'
import type { XpDataSourceEditComponent } from '../setting/data-sources/edit/edit.component'
import { registerDataSourceCreateCommand } from './data-source-create-client-command'

export function injectDataSourceCreateCommand() {
  const registry = inject(ViewClientCommandRegistry)
  const store = inject(Store)
  const dialog = inject(Dialog)
  const destroyRef = inject(DestroyRef)
  const typesService = inject(DataSourceTypesService)
  let active: { typeId?: string; promise: Promise<Partial<IDataSource> | undefined> } | undefined
  let dialogRef: DialogRef<Partial<IDataSource>, XpDataSourceCreationComponent> | undefined
  let editing: { id: string; promise: Promise<boolean | undefined> } | undefined
  let editDialogRef: DialogRef<boolean, XpDataSourceEditComponent> | undefined
  const canManage = () => store.hasPermission(PermissionsEnum.DATA_SOURCE_EDIT)
  const scope = () => JSON.stringify([store.userId, store.organizationId])
  let dialogScope: string | undefined
  const scopeChanges = merge(store.user$, store.activeScope$, store.userRolePermissions$).subscribe(() => {
    if (dialogScope && (!canManage() || scope() !== dialogScope)) {
      dialogRef?.close()
      editDialogRef?.close()
    }
  })
  const unregister = registerDataSourceCreateCommand(registry, {
    canCreate: canManage,
    listTypes: async () => {
      const initialScope = scope()
      const types = await firstValueFrom(typesService.getAll())
      if (destroyRef.destroyed || !canManage() || scope() !== initialScope) return []
      return types.map((type) => ({
        id: type.id,
        name: type.name ?? type.type ?? type.id,
        type: type.type,
        protocol: type.protocol
      }))
    },
    create: (typeId) => {
      if (editing || (active && active.typeId !== typeId)) return Promise.resolve(undefined)
      if (!active) {
        const initialScope = scope()
        const promise = (async () => {
          if (typeId && !(await firstValueFrom(typesService.getAll())).some((type) => type.id === typeId))
            throw new Error('Data source type is unavailable.')
          const { XpDataSourceCreationComponent } = await import('../setting/data-sources/creation/creation.component')
          if (destroyRef.destroyed || !canManage() || scope() !== initialScope) return undefined
          dialogScope = initialScope
          dialogRef = dialog.open<Partial<IDataSource>, { typeId?: string }, XpDataSourceCreationComponent>(
            XpDataSourceCreationComponent,
            {
              data: { typeId },
              backdropClass: 'backdrop-blur-xs-black',
              panelClass: 'xp-overlay-pane-dialog',
              maxWidth: 'calc(100vw - 32px)'
            }
          )
          return firstValueFrom(dialogRef.closed, { defaultValue: undefined })
        })().finally(() => {
          active = undefined
          dialogRef = undefined
          dialogScope = undefined
        })
        active = { typeId, promise }
      }
      return active.promise
    },
    edit: (id) => {
      if (active || (editing && editing.id !== id)) return Promise.resolve(undefined)
      if (!editing) {
        const initialScope = scope()
        const promise = (async () => {
          const { XpDataSourceEditComponent } = await import('../setting/data-sources/edit/edit.component')
          if (destroyRef.destroyed || !canManage() || scope() !== initialScope) return undefined
          dialogScope = initialScope
          editDialogRef = dialog.open<boolean, Pick<IDataSource, 'id'>, XpDataSourceEditComponent>(
            XpDataSourceEditComponent,
            {
              data: { id },
              backdropClass: 'backdrop-blur-xs-black',
              panelClass: 'xp-overlay-pane-dialog',
              maxWidth: 'calc(100vw - 32px)'
            }
          )
          return firstValueFrom(editDialogRef.closed, { defaultValue: undefined })
        })().finally(() => {
          editing = undefined
          editDialogRef = undefined
          dialogScope = undefined
        })
        editing = { id, promise }
      }
      return editing.promise
    }
  })
  destroyRef.onDestroy(() => {
    unregister()
    scopeChanges.unsubscribe()
    dialogRef?.close()
    editDialogRef?.close()
  })
}
