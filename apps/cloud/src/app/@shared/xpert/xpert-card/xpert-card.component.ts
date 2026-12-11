import { CdkMenuModule } from '@angular/cdk/menu'

import { booleanAttribute, Component, computed, effect, inject, input, output } from '@angular/core'
import { Router } from '@angular/router'
import { ZardIconComponent, XpHighlightDirective } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { DateRelativePipe, injectHelpWebsite, IXpert, XpertTypeEnum } from '../../../@core'
import { EmojiAvatarComponent } from '../../avatar'
import { UserPipe } from '../../pipes'
import { TagComponent } from '../../tag'
import { ZardTooltipImports } from '@xpert-ai/headless-ui'
@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    TranslateModule,
    CdkMenuModule,
    ...ZardTooltipImports,
    XpHighlightDirective,
    EmojiAvatarComponent,
    TagComponent,
    UserPipe,
    DateRelativePipe
  ],
  selector: 'xpert-card',
  templateUrl: 'xpert-card.component.html',
  styleUrls: ['xpert-card.component.scss']
})
export class XpertCardComponent {
  eXpertTypeEnum = XpertTypeEnum

  readonly helpWebsite = injectHelpWebsite()
  readonly #router = inject(Router)

  // Inputs
  readonly xpert = input<IXpert>()
  readonly inline = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })
  readonly editable = input<boolean, string | boolean>(false, {
    transform: booleanAttribute
  })
  readonly highlight = input<string>()

  // Outputs
  readonly delete = output<string>()

  readonly tags = computed(() => this.xpert()?.tags)
  readonly tagsTitle = computed(() =>
    this.tags()
      ?.map((t) => t.name)
      .join(',')
  )

  edit() {
    this.#router.navigate(['/xpert/x', this.xpert().id])
  }
}
