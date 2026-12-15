import { booleanAttribute, Component, computed, input } from '@angular/core'
import { ZardIconComponent, XpHighlightDirective } from '@xpert-ai/headless-ui'
import { XpI18nPipe } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'
import { injectHelpWebsite, IXpertToolset, XpertToolsetCategoryEnum } from '../../../@core'
import { EmojiAvatarComponent } from '../../avatar'
import { UserPipe } from '../../pipes'
import { TagComponent } from '../../tag'

@Component({
  standalone: true,
  imports: [
    ZardIconComponent,
    TranslateModule,
    XpHighlightDirective,
    EmojiAvatarComponent,
    XpI18nPipe,
    TagComponent,
    UserPipe
  ],
  selector: 'xpert-toolset-card',
  templateUrl: 'toolset.component.html',
  styleUrls: ['toolset.component.scss']
})
export class ToolsetCardComponent {
  eXpertToolsetCategoryEnum = XpertToolsetCategoryEnum

  readonly helpWebsite = injectHelpWebsite()

  readonly toolset = input<IXpertToolset>()
  readonly inline = input<boolean, boolean | string>(false, {
    transform: booleanAttribute
  })
  readonly highlight = input<string>()
  readonly editable = input<boolean, string | boolean>(false, {
    transform: booleanAttribute
  })

  readonly tags = computed(() => this.toolset()?.tags)
  readonly tagsTitle = computed(() =>
    this.tags()
      ?.map((t) => t.name)
      .join(',')
  )
}
