import {
  ZardIconComponent,
  XpDialogActionGroupDirective,
  ZardButtonComponent,
  ZardDialogService,
  ZardTooltipImports
} from '@xpert-ai/headless-ui'
import { Component, computed, inject, input, signal } from '@angular/core'
import { toObservable, toSignal } from '@angular/core/rxjs-interop'
import { nonNullable } from '@xpert-ai/contracts'
import { TranslateModule } from '@ngx-translate/core'
import { injectUser, IUser, IXpertWorkspace, XpertWorkspaceService } from 'apps/cloud/src/app/@core'
import { UserProfileInlineComponent, UserRoleSelectComponent } from 'apps/cloud/src/app/@shared/user'
import { uniqBy } from 'lodash-es'
import { EMPTY, filter, switchMap } from 'rxjs'
import { UserPipe } from 'apps/cloud/src/app/@shared/pipes'
import { Dialog } from '@angular/cdk/dialog'

@Component({
  selector: 'xpert-workspace-members',
  standalone: true,
  imports: [
    ZardIconComponent,
    XpDialogActionGroupDirective,
    ZardButtonComponent,
    UserPipe,
    TranslateModule,
    ...ZardTooltipImports,
    UserProfileInlineComponent
  ],
  templateUrl: './members.component.html',
  styleUrl: './members.component.scss'
})
export class XpertWorkspaceMembersComponent {
  readonly workspaceService = inject(XpertWorkspaceService)
  readonly #dialog = inject(Dialog)
  readonly me = injectUser()

  // Inputs
  readonly workspace = input<IXpertWorkspace>()

  // States
  readonly workspaceId = computed(() => this.workspace()?.id)
  readonly owner = computed(() => this.workspace()?.owner)

  readonly members = signal<IUser[]>([])

  readonly allMembers = computed(() => (this.owner() ? [this.owner(), ...this.members()] : this.members()))

  private membersSub = toObservable(this.workspaceId)
    .pipe(
      filter(nonNullable),
      switchMap((id) => this.workspaceService.getMembers(id))
    )
    .subscribe((members) => this.members.set(members))

  updateMembers(users: IUser[]) {
    this.members.update((members) => {
      return uniqBy([...members, ...users], 'id')
    })
    return this.workspaceService.updateMembers(
      this.workspaceId(),
      this.members().map((user) => user.id)
    )
  }

  openAddUser() {
    this.#dialog
      .open<{ users: IUser[] }>(UserRoleSelectComponent, {
        backdropClass: 'backdrop-blur-xs-black',
        panelClass: 'xp-overlay-pane-dialog',
        maxWidth: 'calc(100vw - 32px)',
        data: {
          loadOnEmptySearch: true,
          excludeUserIds: this.allMembers().map((user) => user.id)
        }
      })
      .closed.pipe(switchMap((result) => (result ? this.updateMembers(result.users) : EMPTY)))
      .subscribe()
  }

  removeMember(user: IUser) {
    this.members.update((members) => members.filter((m) => m.id !== user.id))
    this.workspaceService
      .updateMembers(
        this.workspaceId(),
        this.members().map((user) => user.id)
      )
      .subscribe()
  }
}
