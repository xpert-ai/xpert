import { Component, input, output } from '@angular/core'
import { FormsModule } from '@angular/forms'
import { I18nObject, IconDefinition, injectHelpWebsite } from '@cloud/app/@core'
import { IconComponent } from '@cloud/app/@shared/avatar'
import { PluginLevel } from '@xpert-ai/contracts'
import { ZardIconComponent, ZardTooltipImports } from '@xpert-ai/headless-ui'
import { XpI18nPipe } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'

export type TPlugin = {
  name: string
  displayName: I18nObject | string
  description: I18nObject | string
  version: string
  artifactNamespace?: string | null
  level?: PluginLevel
  deprecated?: boolean
  deprecationMessage?: I18nObject | string
  category: string
  icon: IconDefinition
  author: {
    name: string
    url: string
  }
  source?: {
    url: string
    type: 'marketplace' | 'github' | 'git' | 'url' | 'npm' | 'website' | 'other'
  }
  keywords?: string[]
}

@Component({
  standalone: true,
  imports: [ZardIconComponent, TranslateModule, FormsModule, XpI18nPipe, IconComponent, ...ZardTooltipImports],
  selector: 'xp-plugin',
  templateUrl: './plugin.component.html',
  styleUrls: ['./plugin.component.scss'],
  animations: []
})
export class PluginComponent {
  readonly installHelpUrl = injectHelpWebsite('/docs/plugin/install')

  // Inputs
  readonly plugin = input<TPlugin>()
  readonly installed = input<boolean>(false)
  readonly pluginNameClick = output<MouseEvent>()
}
