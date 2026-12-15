import { Dialog } from '@angular/cdk/dialog'
import { inject, type Signal } from '@angular/core'
import { TranslateService } from '@ngx-translate/core'
import { firstValueFrom } from 'rxjs'
import {
  getErrorMessage,
  injectToastr,
  SkillPackageService,
  type ISkillMarketFeaturedSkill,
  type ISkillRepositoryIndex,
  type IXpertWorkspace
} from '@cloud/app/@core'
import { ExploreSkillDetailDialogComponent } from './detail/detail-dialog.component'
import { ExploreSkillInstallComponent } from './install/install.component'

export function injectSkillActions(workspace: Signal<IXpertWorkspace | null>) {
  const dialog = inject(Dialog)
  const skillPackageService = inject(SkillPackageService)
  const toastr = injectToastr()
  const translate = inject(TranslateService)
  let installing = false

  function openSkillDetail(item: ISkillRepositoryIndex, featured: ISkillMarketFeaturedSkill | null = null) {
    const dialogRef = dialog.open(ExploreSkillDetailDialogComponent, {
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 32px)',
      data: {
        item,
        featured,
        defaultWorkspaceName: workspace()?.name ?? null
      }
    })

    dialogRef.closed.subscribe((action) => {
      if (action === 'install') {
        void install(item)
      }
    })
  }

  async function install(item: ISkillRepositoryIndex) {
    if (installing) {
      return
    }

    const workspaceId = workspace()?.id
    if (workspaceId) {
      await installToWorkspace(workspaceId, item)
      return
    }

    dialog.open(ExploreSkillInstallComponent, {
      backdropClass: 'backdrop-blur-xs-black',
      panelClass: 'xp-overlay-pane-dialog',
      maxWidth: 'calc(100vw - 32px)',
      data: item
    })
  }

  async function installToWorkspace(workspaceId: string, item: ISkillRepositoryIndex) {
    if (!workspaceId || !item.id) {
      return
    }

    installing = true
    try {
      await firstValueFrom(skillPackageService.installPackage(workspaceId, item.id))
      toastr.success(
        translate.instant('XP.Explore.SkillInstallSuccess', {
          Default: 'Skill is ready. Existing installs are reused, and newer versions update automatically.'
        })
      )
    } catch (error) {
      toastr.error(getErrorMessage(error))
    } finally {
      installing = false
    }
  }

  return { openSkillDetail, install }
}
