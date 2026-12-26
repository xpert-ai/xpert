import {
  ZardIconComponent,
  ZardAlertDialogService,
  ZardButtonComponent,
  XpDialogFrameImports,
  ZardInputDirective,
  ZardSelectImports,
  ZardSelectValue
} from '@xpert-ai/headless-ui'
import { DialogRef } from '@angular/cdk/dialog'
import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  ViewContainerRef,
  computed,
  inject,
  signal,
  viewChild
} from '@angular/core'
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop'
import { FormsModule } from '@angular/forms'
import { RouterLink } from '@angular/router'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { EmojiAvatarComponent } from '@cloud/app/@shared/avatar'
import { XpertSettingsEditor } from './xpert-settings.editor'
import { XPERT_SETTINGS_SECTIONS, type XpertSettingsSection } from './xpert-settings.types'
import { SettingsBasicComponent } from './settings-basic.component'
import { SettingsConversationComponent } from './settings-conversation.component'
import { SettingsWorkbenchComponent } from './settings-workbench.component'
import { SettingsMemoryComponent } from './settings-memory.component'
import { SettingsCapabilitiesComponent } from './settings-capabilities.component'
import { SettingsAssistantCapabilitiesComponent } from './settings-assistant-capabilities.component'
import { AssistantPersonalizationComponent } from '../../../features/setting/assistant/assistant-personalization.component'
import { AssistantTriggersComponent } from '../../../features/setting/assistant/assistant-triggers.component'
import { XpertSettingsContextService } from '../../../@core/services/xpert-settings-context.service'
import { ASSISTANT_SETTINGS_CONTEXT } from './assistant-settings-context'
import { SettingsExternalExpertsComponent } from './settings-external-experts.component'
import { SettingsSubagentsComponent } from './settings-subagents.component'
import { SettingsStatisticsComponent } from './settings-statistics.component'
import { SettingsMiddlewareComponent } from './settings-middleware.component'

/**
 * @deprecated This Angular Assistant settings dialog is legacy. Implement new Assistant settings in the React
 * Workbench View provided by AssistantSettingsViewProvider instead.
 */
@Component({
  selector: 'xp-xpert-settings-dialog',
  standalone: true,
  imports: [
    ZardIconComponent,
    FormsModule,
    RouterLink,
    TranslateModule,
    ZardButtonComponent,
    ZardInputDirective,
    ...ZardSelectImports,
    EmojiAvatarComponent,
    SettingsBasicComponent,
    SettingsConversationComponent,
    SettingsWorkbenchComponent,
    SettingsMemoryComponent,
    SettingsCapabilitiesComponent,
    SettingsAssistantCapabilitiesComponent,
    AssistantPersonalizationComponent,
    AssistantTriggersComponent,
    SettingsStatisticsComponent,
    SettingsExternalExpertsComponent,
    SettingsSubagentsComponent,
    SettingsMiddlewareComponent,
    ...XpDialogFrameImports
  ],
  providers: [
    XpertSettingsEditor,
    XpertSettingsContextService,
    { provide: ASSISTANT_SETTINGS_CONTEXT, useExisting: XpertSettingsContextService }
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class:
      'block [--assistant-settings-item-radius:12px] h-[min(780px,calc(100dvh-32px))] w-[min(1120px,calc(100vw-32px))]'
  },
  templateUrl: './xpert-settings-dialog.component.html'
})
export class XpertSettingsDialogComponent {
  readonly editor = inject(XpertSettingsEditor)
  readonly source = this.editor.source
  private readonly ref = inject(DialogRef)
  private readonly alerts = inject(ZardAlertDialogService)
  private readonly viewContainerRef = inject(ViewContainerRef)
  private readonly destroyRef = inject(DestroyRef)
  private confirmingDiscard = false
  private readonly translate = inject(TranslateService)
  private readonly language = toSignal(this.translate.onLangChange)
  readonly content = viewChild<ElementRef<HTMLElement>>('content')
  readonly query = signal('')
  readonly personalization = viewChild(AssistantPersonalizationComponent)
  readonly subagents = viewChild(SettingsSubagentsComponent)
  readonly capabilities = viewChild(SettingsAssistantCapabilitiesComponent)
  readonly skills = viewChild<SettingsMiddlewareComponent>('skills')
  readonly middleware = viewChild<SettingsMiddlewareComponent>('middleware')
  readonly visitedSections = signal(new Set<XpertSettingsSection>([this.editor.section()]))
  readonly pendingSections = computed<XpertSettingsSection[]>(() => [
    ...(this.personalization()?.dirty ? ['personalization' as const] : []),
    ...(this.subagents()?.dirty() ? ['subagents' as const] : []),
    ...(this.capabilities()?.dirty() ? [this.capabilities().pendingSection()] : []),
    ...(this.skills()?.dirty() ? ['skills' as const] : []),
    ...(this.middleware()?.dirty() ? ['middleware' as const] : [])
  ])
  readonly statistics = viewChild(SettingsStatisticsComponent)
  readonly sections = computed(() =>
    XPERT_SETTINGS_SECTIONS.filter(({ key }) => key !== 'personalization' || !!this.editor.data.binding)
  )
  readonly groups = ['Basic', 'Experience', 'Execution']
  readonly filteredSections = computed(() => {
    this.language()
    const query = this.query().trim().toLocaleLowerCase()
    return this.sections().filter(
      ({ key }) =>
        !query ||
        [
          key,
          this.translate.instant(`XP.XpertSettings.Menu.${key}`),
          this.translate.instant(`XP.XpertSettings.Description.${key}`),
          this.translate.instant(`XP.XpertSettings.Keywords.${key}`)
        ]
          .join(' ')
          .toLocaleLowerCase()
          .includes(query)
    )
  })
  readonly invalid = computed(() => this.editor.invalidSections().includes(this.editor.section()))

  constructor() {
    this.ref.backdropClick.pipe(takeUntilDestroyed()).subscribe(() => this.close())
    this.ref.keydownEvents.pipe(takeUntilDestroyed()).subscribe((event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        this.close()
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault()
        event.stopPropagation()
        void this.saveCurrent()
      }
    })
  }
  groupSections(group: string) {
    return this.filteredSections().filter((section) => section.group === group)
  }
  select(section: XpertSettingsSection) {
    this.visitedSections.update((visited) => new Set([...visited, section === 'runtime' ? 'capabilities' : section]))
    this.editor.select(section)
    this.content()?.nativeElement.scrollTo({ top: 0 })
  }
  selectFromMenu(value: ZardSelectValue | ZardSelectValue[]) {
    const section = this.sections().find((section) => section.key === value)
    if (section) this.select(section.key)
  }
  async saveCurrent() {
    if (this.editor.publishing() || this.editor.savingDraft() || this.editor.composing()) return
    if (this.editor.draftOnly && !['personalization', 'statistics'].includes(this.editor.section())) {
      await this.saveChanges()
      return
    }
    if (this.editor.section() === 'personalization') await this.personalization()?.save()
    else if (this.editor.section() === 'capabilities' || this.editor.section() === 'speech')
      await this.capabilities()?.save()
    else if (this.editor.section() === 'subagents') await this.subagents()?.save()
    else if (this.editor.section() === 'skills') await this.skills()?.save()
    else if (this.editor.section() === 'middleware') await this.middleware()?.save()
    else if (this.editor.section() !== 'statistics') await this.editor.saveNow()
  }
  async saveChanges() {
    const prepare = async () => {
      for (const [section, component] of [
        ['subagents', this.subagents()],
        ['skills', this.skills()],
        ['middleware', this.middleware()]
      ] as const) {
        if (component?.dirty() && !(await component.save())) {
          this.select(section)
          return false
        }
      }
      const capabilities = this.capabilities()
      if (capabilities && !(await (this.editor.draftOnly ? capabilities.save() : capabilities.preparePublish()))) {
        this.select(this.capabilities().pendingSection())
        return false
      }
      return true
    }
    if (this.editor.draftOnly) await this.editor.saveDraft(prepare)
    else await this.editor.saveAndPublish(prepare)
  }
  close() {
    if (
      this.confirmingDiscard ||
      this.editor.closing() ||
      this.source.saving() ||
      this.editor.publishing() ||
      this.editor.savingDraft() ||
      this.editor.composing() ||
      this.personalization()?.saving()
    )
      return
    if (this.source.unsaved() || this.editor.invalidSections().length || this.pendingSections().length) {
      this.confirmingDiscard = true
      this.alerts
        .confirm({
          title: this.translate.instant('XP.AssistantSettings.UnsavedChanges'),
          description: this.translate.instant('XP.XpertSettings.DiscardUnapplied'),
          cancelText: this.translate.instant('XP.XpertSettings.KeepEditing'),
          actionText: this.translate.instant('XP.XpertSettings.DiscardInvalid'),
          destructive: true,
          viewContainerRef: this.viewContainerRef
        })
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe((discard) => {
          this.confirmingDiscard = false
          if (discard) {
            this.source.discard?.()
            this.finishClose()
          }
        })
      return
    }
    this.finishClose()
  }
  private finishClose() {
    this.editor.closing.set(true)
    this.ref.close(this.source.draft())
  }
}
