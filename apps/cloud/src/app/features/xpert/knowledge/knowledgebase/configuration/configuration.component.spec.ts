import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { ActivatedRoute, Router } from '@angular/router'
import { EMPTY, of, throwError } from 'rxjs'
import { I18nService } from '@cloud/app/@shared/i18n'
import { IKnowledgebase, KnowledgebaseService, Store, ToastrService } from '../../../../../@core'
import { KnowledgebaseComponent } from '../knowledgebase.component'
import { KnowledgeConfigurationComponent } from './configuration.component'
import { ZardAlertDialogService } from '@xpert-ai/headless-ui'
import { TranslateModule } from '@ngx-translate/core'

jest.mock('../knowledgebase.component', () => ({ KnowledgebaseComponent: class {} }))
jest.mock('apps/cloud/src/app/@shared/copilot', () => ({ CopilotModelSelectComponent: class {} }))
jest.mock('@cloud/app/@shared/knowledge', () => ({ KnowledgeRetrievalSettingsComponent: class {} }))
jest.mock('../../../../../@shared/avatar/', () => ({ EmojiAvatarComponent: class {} }))

describe('knowledgebase configuration save', () => {
  afterEach(() => TestBed.resetTestingModule())

  function createHarness() {
    const knowledgebase = {
      id: 'kb-1',
      documentNum: 0,
      description: 'Before',
      copilotModel: { id: 'embedding-1', copilotId: 'connection-1', model: 'embedding-a' },
      chatModel: { id: 'llm-1', model: 'llm' },
      wikiConfig: { enabled: true, extractionGranularity: 'standard' }
    } as IKnowledgebase
    const api = {
      update: jest.fn(() => of(knowledgebase)),
      updateWikiConfiguration: jest.fn(() => of(knowledgebase)),
      getGraphStatus: jest.fn(() => EMPTY),
      recoverEmbeddingRebuild: jest.fn(() => of(knowledgebase)),
      retryEmbeddingRebuild: jest.fn(() => of(knowledgebase)),
      getDetail: jest.fn(() => EMPTY)
    }
    const parent = { knowledgebase: signal(knowledgebase), refresh: jest.fn() }
    const toastr = { error: jest.fn(), success: jest.fn() }
    const confirm = jest.fn(() => of(true))
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: ZardAlertDialogService, useValue: { confirm } },
        { provide: KnowledgebaseService, useValue: api },
        { provide: KnowledgebaseComponent, useValue: parent },
        { provide: ToastrService, useValue: toastr },
        { provide: Store, useValue: { selectOrganizationId: () => of('org-1') } },
        { provide: Router, useValue: {} },
        { provide: ActivatedRoute, useValue: {} },
        { provide: I18nService, useValue: { instant: (key: string) => key, language: signal('en') } }
      ]
    })
    const component = TestBed.runInInjectionContext(() => new KnowledgeConfigurationComponent())
    TestBed.flushEffects()
    return { component, api, parent, toastr, confirm }
  }

  it('includes ordinary settings in the single Wiki configuration request', () => {
    const { component, api, parent } = createHarness()
    component.description.set('After')
    TestBed.flushEffects()

    component.save()

    expect(api.update).not.toHaveBeenCalled()
    expect(api.updateWikiConfiguration).toHaveBeenCalledTimes(1)
    expect(api.updateWikiConfiguration).toHaveBeenCalledWith(
      'kb-1',
      expect.objectContaining({
        settings: expect.objectContaining({ description: 'After' }),
        wikiConfig: expect.objectContaining({ enabled: true }),
        wikiModel: null
      })
    )
    expect(parent.refresh).toHaveBeenCalledTimes(1)
    expect(component.loading()).toBe(false)
  })

  it('does not issue a separate settings update or report success after rejected Wiki validation', () => {
    const { component, api, parent, toastr } = createHarness()
    api.updateWikiConfiguration.mockReturnValue(throwError(() => new Error('Wiki validation failed')))

    component.save()

    expect(api.update).not.toHaveBeenCalled()
    expect(api.updateWikiConfiguration).toHaveBeenCalledTimes(1)
    expect(parent.refresh).not.toHaveBeenCalled()
    expect(toastr.error).toHaveBeenCalled()
    expect(toastr.success).not.toHaveBeenCalled()
    expect(component.loading()).toBe(false)
  })
  it('refreshes state after authorized recovery and surfaces a still-running refusal', () => {
    const { component, api, parent, toastr } = createHarness()
    component.recoverEmbeddingRebuild()
    expect(api.recoverEmbeddingRebuild).toHaveBeenCalledWith('kb-1')
    expect(parent.refresh).toHaveBeenCalledTimes(1)
    api.recoverEmbeddingRebuild.mockReturnValue(throwError(() => new Error('still running')))
    component.recoverEmbeddingRebuild()
    expect(toastr.error).toHaveBeenCalled()
    expect(component.loading()).toBe(false)
    expect(parent.refresh).toHaveBeenCalledTimes(1)
  })

  it('uses the pending rebuild retry endpoint without overwriting model configuration', () => {
    const { component, api, parent } = createHarness()
    component.retryEmbeddingRebuild()
    expect(api.retryEmbeddingRebuild).toHaveBeenCalledWith('kb-1')
    expect(api.update).not.toHaveBeenCalled()
    expect(api.updateWikiConfiguration).not.toHaveBeenCalled()
    expect(parent.refresh).toHaveBeenCalledTimes(1)
  })

  it('persists a provider-only change without confirmation or migration notice', async () => {
    const { component, api, confirm } = createHarness()
    component.copilotModel.set({ model: 'embedding-a', copilotId: 'connection-2' })
    expect(component.embeddingModelDraftChanged()).toBe(true)
    expect(component.embeddingMigrationRequired()).toBe(false)
    await component.save()
    expect(confirm).not.toHaveBeenCalled()
    expect(api.updateWikiConfiguration).toHaveBeenCalledWith(
      'kb-1',
      expect.objectContaining({
        settings: expect.objectContaining({ copilotModel: expect.objectContaining({ copilotId: 'connection-2' }) })
      })
    )
  })

  it('requires confirmation for a different model name on the same provider', async () => {
    const { component, api, confirm } = createHarness()
    component.copilotModel.set({ model: 'embedding-b', copilotId: 'connection-1' })
    expect(component.embeddingMigrationRequired()).toBe(true)
    confirm.mockReturnValueOnce(of(false))
    await component.save()
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(api.updateWikiConfiguration).not.toHaveBeenCalled()
    await component.save()
    expect(api.updateWikiConfiguration).toHaveBeenCalledTimes(1)
  })
})
