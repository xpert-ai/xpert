import { ZardIconComponent } from '@xpert-ai/headless-ui'
import { Component, computed, input, output } from '@angular/core'
import { RouterLink } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { resolveI18nText } from '@xpert-ai/contracts'
import { injectLanguage } from '@cloud/app/@core/providers/translate'
import type { PackageSummary } from './agent-plugins.model'

@Component({
  standalone: true,
  selector: 'xp-agent-plugin-capabilities',
  imports: [ZardIconComponent, RouterLink, TranslateModule],
  templateUrl: './agent-plugin-capabilities.component.html'
})
export class AgentPluginCapabilitiesComponent {
  readonly descriptor = input.required<PackageSummary['descriptor']>()
  readonly navigate = output<void>()
  private readonly language = injectLanguage()

  // Use resolved declarations, not manifest references that may have failed import validation.
  readonly applicationTitle = computed(
    () =>
      resolveI18nText(this.descriptor().extension?.interface?.displayName, this.language()) || this.descriptor().name
  )

  readonly projectCapabilities = computed(() => [
    ...(this.descriptor().extension?.projectTypes ?? []).map((type) => ({
      id: `project-type:${type.key}`,
      title: resolveI18nText(type.title, this.language()),
      type: 'ProjectType',
      icon: 'huge-folder',
      description: ''
    })),
    ...(this.descriptor().projectApps ?? []).flatMap((app) => {
      const title = (value: Parameters<typeof resolveI18nText>[0]) => resolveI18nText(value, this.language())
      const pipeline = app.configuration.template
      return [
        {
          id: `${app.declaration.key}:project`,
          title: title(app.declaration.projectType.title),
          type: 'ProjectType',
          icon: 'huge-folder',
          description: ''
        },
        {
          id: `${app.declaration.key}:pipeline`,
          title: title(pipeline.title),
          type: 'Pipeline',
          icon: 'huge-workflow',
          description: [...pipeline.stages]
            .sort((a, b) => a.order - b.order)
            .map((stage) => title(stage.label))
            .join(' → ')
        },
        {
          id: `${app.declaration.key}:form`,
          title: title(pipeline.title),
          type: 'ConfigurationForm',
          icon: 'huge-list-settings',
          description: title(app.form.description)
        },
        {
          id: `${app.declaration.key}:document`,
          title: title(app.document.title),
          type: 'RequirementsDocument',
          icon: 'huge-file-text',
          description: ''
        }
      ]
    })
  ])
}
