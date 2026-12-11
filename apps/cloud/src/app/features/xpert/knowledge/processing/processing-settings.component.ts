import { Component, computed, input } from '@angular/core'
import { FormsModule, ReactiveFormsModule } from '@angular/forms'
import { TranslateModule } from '@ngx-translate/core'
import { JSONSchemaFormComponent } from '@cloud/app/@shared/forms'
import { IntegrationSelectComponent } from '@cloud/app/@shared/integration'
import { CopilotModelSelectComponent } from '@cloud/app/@shared/copilot'
import { AiModelTypeEnum, IKnowledgeDocument, ModelFeature, isNativeKnowledgeTableDocument } from '@cloud/app/@core'
import {
  ZardIconComponent,
  XpI18nPipe,
  ZardAccordionImports,
  ZardButtonComponent,
  ZardCheckboxComponent,
  ZardInputDirective,
  ZardFormImports,
  ZardSelectImports,
  ZardSliderComponent,
  ZardSwitchComponent,
  ZardTagSelectComponent
} from '@xpert-ai/headless-ui'
import { KnowledgeProcessingForm, KnowledgeProcessingSection, PROCESSING_I18N_PREFIX } from './processing-form'
import { documentFileType } from './document-file-types'
import { ParentChildChunkSettingsComponent } from './parent-child-settings.component'
import { ParserEngineRow } from './parser-engine-rows'
import { isRecordSpreadsheetFormat } from './spreadsheet-parser-mode'

@Component({
  standalone: true,
  selector: 'xp-knowledge-processing-settings',
  imports: [
    ZardIconComponent,
    FormsModule,
    ReactiveFormsModule,
    TranslateModule,
    JSONSchemaFormComponent,
    IntegrationSelectComponent,
    CopilotModelSelectComponent,
    XpI18nPipe,
    ...ZardAccordionImports,
    ZardButtonComponent,
    ZardCheckboxComponent,
    ZardInputDirective,
    ...ZardFormImports,
    ...ZardSelectImports,
    ZardSliderComponent,
    ZardSwitchComponent,
    ZardTagSelectComponent,
    ParentChildChunkSettingsComponent
  ],
  templateUrl: './processing-settings.component.html'
})
export class KnowledgeProcessingSettingsComponent {
  readonly form = input.required<KnowledgeProcessingForm>()
  readonly section = input.required<KnowledgeProcessingSection>()
  readonly scope = input<'knowledgebase' | 'documents'>('knowledgebase')
  readonly showHeading = input(true)
  readonly documents = input<Partial<IKnowledgeDocument>[] | null>(null)
  readonly fileTypes = computed(() => new Set((this.documents() ?? []).map(documentFileType)))
  readonly showPdfParser = computed(() => this.documents() === null || this.fileTypes().has('pdf'))
  readonly parserRows = computed(() =>
    this.form()
      .parserFormats()
      .map((row) => ({
        ...row,
        extensions: row.extensions.filter(
          (extension) => this.documents() === null || this.fileTypes().has(extension.slice(1))
        )
      }))
      .filter((row) => row.extensions.length > 0)
  )
  readonly nativeTableDocuments = computed(() => this.documents()?.filter(isNativeKnowledgeTableDocument) ?? [])
  readonly showExcelHeader = computed(
    () =>
      this.documents() === null ||
      this.nativeTableDocuments().some((document) => ['xls', 'xlsx'].includes(documentFileType(document)))
  )
  readonly showTableMetadata = computed(() => this.documents() === null || this.nativeTableDocuments().length > 0)
  readonly i18nPrefix = PROCESSING_I18N_PREFIX
  readonly eAiModelTypeEnum = AiModelTypeEnum
  readonly eModelFeature = ModelFeature
  readonly isRecordSpreadsheetRow = (row: ParserEngineRow) =>
    row.extensions.every((extension) => isRecordSpreadsheetFormat(extension))
  readonly defaultsHint = computed(() =>
    this.scope() === 'documents'
      ? 'XP.Knowledgebase.Import.DefaultsHint'
      : this.i18nPrefix + '.Implemented.DefaultsHelp'
  )
}
