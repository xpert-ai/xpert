import { signal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { provideRouter, Router } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { of, Subject, throwError } from 'rxjs'
import { SkillRepositoryIndexService, XpertConnectorService, XpertTemplateService } from '@cloud/app/@core'
import { ApplicationScopeService } from '@cloud/app/@core/services/application-scope.service'
import { ExploreDirectoryComponent } from './directory.component'

jest.mock('@cloud/app/@core', () => ({
  SkillRepositoryIndexService: class {},
  XpertTemplateService: class {},
  XpertConnectorService: class {},
  resolveI18nText: (text: string) => text
}))
jest.mock('@cloud/app/@core/services/application-scope.service', () => ({ ApplicationScopeService: class {} }))
jest.mock('../skills/skill-actions', () => ({ injectSkillActions: () => ({ openSkillDetail: jest.fn() }) }))

describe('Explore resource directory', () => {
  const skill = { id: '1', name: 'coauthor', description: 'Draft documents' }
  const index = { getMarketplace: jest.fn() }
  const connectors = { scopedDefinitions: jest.fn() }
  const templates = { getSkillsMarket: jest.fn() }
  const scope = { key: signal('org'), isTenant: signal(false) }
  let fixture: ComponentFixture<ExploreDirectoryComponent>
  const settle = async () => {
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
  }

  beforeEach(async () => {
    jest.resetAllMocks()
    scope.key.set('org')
    scope.isTenant.set(false)
    index.getMarketplace.mockReturnValue(of({ items: [skill], total: 1 }))
    templates.getSkillsMarket.mockReturnValue(of({ featured: [{ skill, title: 'Write together' }] }))
    connectors.scopedDefinitions.mockReturnValue(of([{ provider: 'docs', label: 'Docs' }]))
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), ExploreDirectoryComponent],
      providers: [
        provideRouter([]),
        { provide: ApplicationScopeService, useValue: scope },
        { provide: SkillRepositoryIndexService, useValue: index },
        { provide: XpertConnectorService, useValue: connectors },
        { provide: XpertTemplateService, useValue: templates }
      ]
    }).compileComponents()
    fixture = TestBed.createComponent(ExploreDirectoryComponent)
    for (const [key, value] of Object.entries({
      search: '',
      workspace: { id: 'default' },
      groups: [],
      loading: false,
      failed: false,
      moreExperts: false
    })) {
      fixture.componentRef.setInput(key, value)
    }
  })

  it('deduplicates featured skills and keeps the selected provider in Explore', async () => {
    const navigate = jest.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true)
    await settle()
    const rows = fixture.componentInstance.visibleRows()
    expect(rows.map((row) => row.title)).toEqual(['Write together', 'Docs'])
    expect(connectors.scopedDefinitions).toHaveBeenCalledWith('workspace', 'default')
    rows[1].run()
    expect(navigate).toHaveBeenCalledWith(['/explore'], {
      queryParams: { tab: 'connectors', search: 'docs' }
    })
    scope.isTenant.set(true)
    scope.key.set('tenant')
    await settle()
    expect(fixture.componentInstance.visibleRows()).toEqual([])
  })

  it('sorts the loaded resources by name and restores the original mixed order', async () => {
    await settle()
    const page = fixture.componentInstance
    const titles = () => page.visibleRows().map((row) => row.title)
    expect(titles()).toEqual(['Write together', 'Docs'])
    page.sort.set('name')
    expect(titles()).toEqual(['Docs', 'Write together'])
    page.sort.set('match')
    expect(titles()).toEqual(['Write together', 'Docs'])
  })

  it('renders already loaded rows while another source is still loading', () => {
    const row = {
      key: 'expert-1',
      kind: 'experts' as const,
      title: 'Expert 1',
      description: 'Available now',
      action: 'Open',
      run: jest.fn()
    }
    fixture.componentRef.setInput('groups', [[row]])
    fixture.componentRef.setInput('loading', true)
    fixture.detectChanges()

    expect(fixture.componentInstance.visibleRows()).toEqual([row])
    expect(fixture.componentInstance.busy()).toBe(true)
  })

  it('hides stale results during a query and ignores the previous response', async () => {
    const late = new Subject()
    index.getMarketplace.mockReturnValueOnce(late)
    fixture.detectChanges()
    expect(fixture.componentInstance.visibleRows()).toHaveLength(0)
    fixture.componentRef.setInput('search', 'Docs')
    index.getMarketplace.mockReturnValueOnce(of({ items: [], total: 0 }))
    await settle()
    late.next({ items: [skill], total: 1 })
    expect(fixture.componentInstance.visibleRows().map((row) => row.title)).toEqual(['Docs'])
  })

  it('requests more skills with an offset and resets pagination on search', async () => {
    index.getMarketplace
      .mockReturnValueOnce(of({ items: [skill], total: 2 }))
      .mockReturnValueOnce(of({ items: [{ id: '2', name: 'Two' }], total: 2 }))
    await settle()
    const page = fixture.componentInstance
    expect(page.hasMore()).toBe(true)
    page.loadMore()
    await settle()
    expect(index.getMarketplace).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 1 }), '')
    expect(page.hasMore()).toBe(false)
    expect(page.skillRows().map((row) => row.title)).toEqual(['Write together', 'Two'])
    fixture.componentRef.setInput('search', 'Draft')
    await settle()
    expect(index.getMarketplace).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 0 }), 'draft')
    expect(page.visibleCount()).toBe(12)
  })

  it('keeps other sources usable on failure and retries only failed sources', async () => {
    connectors.scopedDefinitions.mockReturnValueOnce(throwError(() => new Error('Offline')))
    await settle()
    expect(fixture.componentInstance.visibleRows().map((row) => row.title)).toEqual(['Write together'])
    expect(fixture.componentInstance.partial()).toBeTruthy()
    fixture.componentInstance.retry()
    await settle()
    expect(fixture.componentInstance.connectorRows()).toHaveLength(1)
    expect(index.getMarketplace).toHaveBeenCalledTimes(1)
  })
})
