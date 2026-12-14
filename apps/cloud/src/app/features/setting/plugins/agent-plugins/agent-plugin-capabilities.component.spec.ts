import { signal } from '@angular/core'
import { ComponentFixture, TestBed } from '@angular/core/testing'
import { provideRouter } from '@angular/router'
import { TranslateModule } from '@ngx-translate/core'
import { AgentPluginCapabilitiesComponent } from './agent-plugin-capabilities.component'

const mockLanguage = signal('en-US')
jest.mock('@cloud/app/@core/providers/translate', () => ({ injectLanguage: () => mockLanguage }))

// Only the resolved display metadata is relevant to this view; import validation is covered by parser tests.
const descriptor = () => ({
  name: 'release-video',
  skills: [],
  servers: [],
  diagnostics: [],
  projectApps: [
    {
      declaration: {
        key: 'video',
        projectType: { key: 'video', title: { en_US: 'Video project', zh_Hans: '视频项目' } }
      },
      configuration: {
        template: {
          title: 'Production',
          stages: [
            { key: 'produce', label: 'Produce', order: 2 },
            { key: 'research', label: 'Research', order: 1 }
          ]
        }
      },
      form: { description: { en_US: 'Choose an executor', zh_Hans: '选择执行者' } },
      document: { title: { en_US: 'Brief', zh_Hans: '需求文档' } }
    }
  ]
})

describe('Agent Plugin capabilities', () => {
  let fixture: ComponentFixture<AgentPluginCapabilitiesComponent>
  beforeEach(() => {
    mockLanguage.set('en-US')
    TestBed.configureTestingModule({
      imports: [AgentPluginCapabilitiesComponent, TranslateModule.forRoot()],
      providers: [provideRouter([])]
    })
    fixture = TestBed.createComponent(AgentPluginCapabilitiesComponent)
  })
  afterEach(() => {
    fixture.destroy()
    TestBed.resetTestingModule()
  })
  const render = (value: unknown) => {
    fixture.componentRef.setInput('descriptor', value)
    fixture.detectChanges()
    return fixture.nativeElement as HTMLElement
  }

  it('shows an independent type without inventing Pipeline or document capabilities', () => {
    const element = render({
      name: 'research-workspace',
      skills: [],
      servers: [],
      diagnostics: [],
      extension: { version: 3, projectTypes: [{ key: 'research', title: 'Research', binding: { kind: 'project' } }] }
    })
    expect(element.textContent).toContain('Research')
    expect(element.textContent).toContain('XP.AgentPlugins.CapabilityProjectType')
    expect(element.textContent).not.toContain('XP.AgentPlugins.CapabilityPipeline')
    expect(element.querySelectorAll('li')).toHaveLength(1)
  })
  it('exposes validated App setup through the linked template independently of Projects', () => {
    const element = render({
      name: 'office',
      skills: [],
      servers: [],
      diagnostics: [],
      appConfig: { assistantTemplateKey: 'desk' },
      extension: { version: 3, interface: { displayName: 'Office App' } }
    })
    expect(element.textContent).toContain('Office App')
    expect(element.textContent).toContain('XP.AgentPlugins.CapabilityApplication')
    expect(element.querySelector('a')?.getAttribute('href')).toContain('agent-plugin%2Foffice%2Fdesk')
    expect(element.querySelectorAll('li')).toHaveLength(1)
  })
  it('shows resolved application capabilities without requiring the removed delivery declaration', () => {
    const data = descriptor()
    const element = render(data)
    for (const label of [
      'CapabilityProjectType',
      'CapabilityPipeline',
      'CapabilityConfigurationForm',
      'CapabilityRequirementsDocument'
    ]) {
      expect(element.textContent).toContain('XP.AgentPlugins.' + label)
    }
    expect(element.textContent).toContain('Video project')
    expect(element.textContent).toContain('Research → Produce')
    expect(element.textContent).toContain('Choose an executor')
    expect(element.textContent).not.toContain('CapabilityDelivery')
    expect(element.querySelectorAll('li')).toHaveLength(4)
    expect(data.projectApps[0].configuration.template.stages[0].key).toBe('produce')
  })
  it('updates localized titles when the language changes', () => {
    const element = render(descriptor())
    mockLanguage.set('zh-Hans')
    fixture.detectChanges()
    expect(element.textContent).toContain('视频项目')
    expect(element.textContent).toContain('选择执行者')
    expect(element.textContent).toContain('需求文档')
    expect(element.textContent).not.toContain('Video project')
  })
  it('does not display raw application references that were not resolved during import', () => {
    const element = render({
      name: 'broken',
      skills: [],
      servers: [],
      diagnostics: [],
      extension: { version: 3, projectApps: [{ key: 'broken-app', path: 'missing/project.json' }] },
      projectApps: []
    })
    expect(element.querySelectorAll('li')).toHaveLength(0)
  })
  it('keeps existing capabilities and signals template navigation', () => {
    const element = render({
      name: 'office',
      skills: [{ key: 'write' }],
      servers: [{ key: 'files' }],
      diagnostics: [],
      templates: [{ key: 'writer', path: 'templates/writer.json' }],
      extension: { version: 3, middlewares: [{ key: 'context' }] }
    })
    expect(element.querySelectorAll('li')).toHaveLength(4)
    expect(element.textContent).toContain('write')
    expect(element.textContent).toContain('files')
    expect(element.textContent).toContain('CapabilityMiddleware')
    const link = element.querySelector('a')!
    expect(link.getAttribute('href')).toContain('/explore/templates/agent-plugin%2Foffice%2Fwriter')
    const navigated = jest.fn()
    fixture.componentInstance.navigate.subscribe(navigated)
    link.dispatchEvent(new MouseEvent('click', { ctrlKey: true, bubbles: true, cancelable: true }))
    expect(navigated).toHaveBeenCalledTimes(1)
  })
  it('lists independent Pipeline templates as package resources that open their detail', () => {
    const element = render({
      name: 'sops',
      skills: [],
      servers: [],
      diagnostics: [],
      extension: {
        version: 4,
        pipelineTemplates: [
          { key: 'review', path: 'pipelines/review/template.json' },
          { key: 'unresolved', path: 'pipelines/unresolved/template.json' }
        ]
      },
      pipelineTemplates: [
        {
          declaration: {
            key: 'review',
            title: { en_US: 'Review SOP', zh_Hans: '审阅 SOP' },
            description: 'Check files'
          }
        }
      ]
    })
    const items = element.querySelectorAll('li')
    expect(items).toHaveLength(2)
    expect(element.textContent).toContain('Review SOP')
    expect(element.textContent).toContain('Check files')
    expect(element.textContent).toContain('XP.AgentPlugins.CapabilityPipelineTemplate')
    const opened = jest.fn()
    fixture.componentInstance.openPipelineTemplate.subscribe(opened)
    items[0].querySelector('button')!.click()
    expect(opened).toHaveBeenCalledWith('review')
    expect(items[1].textContent).toContain('unresolved')
  })
})
