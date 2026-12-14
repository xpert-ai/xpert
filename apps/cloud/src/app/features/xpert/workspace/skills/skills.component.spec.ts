import { Dialog } from '@angular/cdk/dialog'
import { signal } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { firstValueFrom, of, Subject, throwError } from 'rxjs'
import { readmeBody, skillSource } from './skill-library'

jest.mock('ngx-markdown', () => {
  const { Component, NgModule } = jest.requireActual('@angular/core')
  @Component({ standalone: true, selector: 'markdown', inputs: ['data'], template: '{{ data }}' })
  class MarkdownComponent {}
  @NgModule({ imports: [MarkdownComponent], exports: [MarkdownComponent] })
  class MarkdownModule {}
  return { MarkdownModule }
})

jest.mock('@cloud/app/@shared/files', () => {
  const { Component, EventEmitter } = require('@angular/core')

  class FileWorkbenchComponent {
    rootId: string | null = null
    rootLabel: string | null = null
    filesLoader?: unknown
    fileLoader?: unknown
    fileSaver?: unknown
    fileUploader?: unknown
    fileDeleter?: unknown
    fileDownloader?: unknown
    mobilePane: 'tree' | 'file' = 'tree'
    readonly mobilePaneChange = new EventEmitter()
    readonly dirty = signal(false)
    readonly guardDirtyBefore = jest.fn(async (action?: () => Promise<void> | void) => {
      await action?.()
      return true
    })
  }

  Component({
    standalone: true,
    selector: 'xp-file-workbench',
    template: '',
    inputs: [
      'rootId',
      'showTreeRefresh',
      'treeTitle',
      'layout',
      'rootLabel',
      'filesLoader',
      'fileLoader',
      'fileSaver',
      'fileUploader',
      'fileDeleter',
      'fileDownloader',
      'mobilePane'
    ],
    outputs: ['mobilePaneChange']
  })(FileWorkbenchComponent)

  return {
    FileWorkbenchComponent
  }
})

jest.mock('@cloud/app/@shared/skills', () => {
  const { Component, EventEmitter } = require('@angular/core')

  class XpertGithubSkillInstallComponent {
    workspaceId: string | null = null
    showTitle = true
    showActions = true
    installing = () => false
    install = jest.fn()
    readonly installed = new EventEmitter()
  }

  class XpertSkillRepositoriesComponent {
    readonly = false
    selectedRepository?: unknown
    readonly selectedRepositoryChange = new EventEmitter()
  }

  class XpertSkillIndexesComponent {
    selectedRepository?: unknown
    readonly installing = new EventEmitter()
  }

  Component({
    standalone: true,
    selector: 'xp-github-skill-install',
    template: '',
    inputs: ['workspaceId', 'showTitle', 'showActions'],
    outputs: ['installed']
  })(XpertGithubSkillInstallComponent)

  Component({
    standalone: true,
    selector: 'xp-skill-repositories',
    template: '',
    inputs: ['readonly', 'selectedRepository'],
    outputs: ['selectedRepositoryChange']
  })(XpertSkillRepositoriesComponent)

  Component({
    standalone: true,
    selector: 'xp-skill-indexes',
    template: '',
    inputs: ['selectedRepository'],
    outputs: ['installing']
  })(XpertSkillIndexesComponent)

  return {
    XpertGithubSkillInstallComponent,
    XpertSkillIndexesComponent,
    XpertSkillRepositoriesComponent
  }
})

jest.mock('@cloud/app/@shared/avatar', () => {
  const { Component } = require('@angular/core')

  class IconComponent {
    icon?: unknown
    size?: number | string | null
  }

  Component({
    standalone: true,
    selector: 'xp-icon',
    template: '',
    inputs: ['icon', 'size']
  })(IconComponent)

  return {
    IconComponent
  }
})

jest.mock('../../../../@core', () => {
  const { inject } = require('@angular/core')

  class SkillPackageService {}
  class ToastrService {}

  return {
    getErrorMessage: (error: unknown) => (error instanceof Error ? error.message : `${error}`),
    injectSkillPackageAPI: () => inject(SkillPackageService),
    injectToastr: () => inject(ToastrService),
    SkillPackageService,
    ToastrService
  }
})

jest.mock('../../assistant-shell/assistant.facade', () => {
  class XpertAssistantFacade {
    workspaceSkillRefresh = () => null
  }

  return {
    XpertAssistantFacade
  }
})

jest.mock('../home/home.component', () => {
  class XpertWorkspaceHomeComponent {}

  return {
    XpertWorkspaceHomeComponent
  }
})

import { FileWorkbenchComponent } from '@cloud/app/@shared/files'
import { SkillPackageService, ToastrService } from '../../../../@core'
import type { ISkillPackage } from '../../../../@core'
import { XpertAssistantFacade } from '../../assistant-shell/assistant.facade'
import { XpertWorkspaceHomeComponent } from '../home/home.component'
import { XpertWorkspaceSkillsComponent } from './skills.component'

function createRepositorySkill(id = 'skill-1'): ISkillPackage {
  return {
    id,
    name: 'analyze-new-repo',
    visibility: 'private',
    packagePath: 'clawhub/analyze-new-repo',
    metadata: {
      name: 'analyze-new-repo',
      version: '1.0.0',
      summary: {
        en_US: 'Analyze unfamiliar repositories.'
      },
      displayName: {
        en_US: 'Analyze New Repo'
      },
      visibility: 'private',
      tags: ['analysis']
    },
    skillIndex: {
      id: 'index-1',
      name: 'Analyze New Repo',
      skillId: 'clawhub/analyze-new-repo',
      skillPath: 'clawhub/analyze-new-repo',
      stats: {
        stars: 42
      },
      publisher: {
        displayName: 'ClawHub'
      },
      repository: {
        id: 'repo-1',
        name: 'clawhub/skills',
        provider: 'github'
      }
    }
  } as ISkillPackage
}

function createLocalSkill(id = 'skill-2'): ISkillPackage {
  return {
    id,
    name: 'custom-skill',
    visibility: 'private',
    packagePath: 'custom-skill',
    metadata: {
      name: 'custom-skill',
      version: '1.0.0',
      displayName: {
        en_US: 'Custom Skill'
      },
      summary: {
        en_US: 'Uploaded manually'
      },
      author: {
        name: 'Workspace Owner'
      },
      visibility: 'private'
    }
  } as ISkillPackage
}

async function setup(
  skills: ISkillPackage[] = [createRepositorySkill(), createLocalSkill()],
  options?: {
    readFailure?: boolean
    readOnly?: boolean
    assistantFacade?: Partial<XpertAssistantFacade>
  }
) {
  const workspace = signal({
    id: 'workspace-1'
  })
  const canWriteWorkspace = signal(!options?.readOnly)
  const skillPackageService = {
    getAllByWorkspace: jest.fn(() => of({ items: skills })),
    installPackage: jest.fn(() => of(createRepositorySkill('skill-3'))),
    delete: jest.fn(() => of(null)),
    uninstallPackages: jest.fn(() => of(null)),
    uninstallPackageInWorkspace: jest.fn(() => of(null)),
    getFiles: jest.fn(),
    getFile: jest.fn(() =>
      options?.readFailure
        ? throwError(() => new Error('not found'))
        : of({ contents: '---\nname: initial\n---\n# Read me' })
    ),
    downloadPackage: jest.fn(() => of(new Blob(['skill package'], { type: 'application/zip' }))),
    saveFile: jest.fn()
  }
  const dialog = {
    open: jest.fn(() => ({
      close: jest.fn(),
      closed: of<boolean | null>(null)
    }))
  }
  const toastr = {
    success: jest.fn(),
    danger: jest.fn()
  }

  TestBed.resetTestingModule()
  await TestBed.configureTestingModule({
    imports: [TranslateModule.forRoot(), XpertWorkspaceSkillsComponent],
    providers: [
      {
        provide: XpertWorkspaceHomeComponent,
        useValue: {
          workspace,
          canWriteWorkspace
        }
      },
      ...(options?.assistantFacade
        ? [
            {
              provide: XpertAssistantFacade,
              useValue: options.assistantFacade
            }
          ]
        : []),
      {
        provide: SkillPackageService,
        useValue: skillPackageService
      },
      {
        provide: Dialog,
        useValue: dialog
      },
      {
        provide: ToastrService,
        useValue: toastr
      }
    ]
  }).compileComponents()

  const fixture = TestBed.createComponent(XpertWorkspaceSkillsComponent)
  fixture.detectChanges()
  await fixture.whenStable()
  fixture.detectChanges()
  // The selected skill starts a second request for its SKILL.md after the list resolves.
  await fixture.whenStable()
  fixture.detectChanges()

  const workbench = fixture.debugElement.query(By.directive(FileWorkbenchComponent))
    ?.componentInstance as FileWorkbenchComponent

  return {
    fixture,
    canWriteWorkspace,
    dialog,
    toastr,
    component: fixture.componentInstance,
    skillPackageService,
    workspace,
    workbench
  }
}

function translations(locale: string) {
  return JSON.parse(readFileSync(join(__dirname, '../../../../../assets/i18n', locale + '.json'), 'utf8'))
}

describe('Workspace skill translations', () => {
  const keys = new Set(
    [
      'skills.component.html',
      'skills.component.ts',
      'skill-library.ts',
      'skill-readme.component.ts',
      'skill-upload-dialog.component.ts',
      '../../../../@shared/skills/github-install/github-install.component.ts',
      '../../../../@shared/skills/install-dialog/install-dialog.component.ts',
      '../../../../@shared/skills/skill-repositories/skill-repositories.component.html',
      '../../../../@shared/skills/indexes/indexes.component.html'
    ].flatMap((file) => readFileSync(join(__dirname, file), 'utf8').match(/\b(?:XP|Pro)\.[\w.]+/g) ?? [])
  )

  it.each(['en', 'en-US', 'zh-Hans', 'zh-CN', 'zh-Hant'])(
    'provides each skill page and install dialog label in %s',
    (locale) => {
      const messages = translations(locale)
      for (const key of keys) {
        expect(messages).toHaveProperty(key, expect.stringMatching(/\S/))
      }
      expect(messages.XP.Skill.SelectedSkillPackages).toContain('{{count}}')
      expect(messages.XP.Skill.GithubSkillInstallSuccess).toContain('{{count}}')
      expect(messages.XP.Skill.Deselect).toContain('{{name}}')
    }
  )
})

describe('XpertWorkspaceSkillsComponent', () => {
  afterEach(() => {
    TestBed.resetTestingModule()
    jest.restoreAllMocks()
  })

  it('updates labels, metadata and search when switching languages without remounting the page', async () => {
    const skill = createLocalSkill()
    skill.metadata.displayName = { en_US: 'Data summary', zh_Hans: '数据摘要', zh_Hant: '資料摘要' }
    skill.metadata.summary = { en_US: 'Summarize reports', zh_Hans: '汇总报表', zh_Hant: '彙整報表' }
    const { component, fixture } = await setup([skill])
    const translate = TestBed.inject(TranslateService)
    for (const locale of ['zh-Hans', 'zh-Hant', 'en-US']) {
      translate.setTranslation(locale, translations(locale))
    }
    await firstValueFrom(translate.use('zh-Hans'))
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('管理文件')
    expect(component.displayName(skill)).toBe('数据摘要')
    expect(component.formatStat(12000)).toBe('1.2万')
    component.search.set('彙整')
    expect(component.filteredSkills()).toHaveLength(0)
    await firstValueFrom(translate.use('zh-Hant'))
    fixture.detectChanges()
    expect(component.filteredSkills()).toHaveLength(1)
    expect(fixture.nativeElement.textContent).toContain('管理檔案')
    expect(fixture.nativeElement.textContent).toContain('資料摘要')
    component.search.set('')
    await firstValueFrom(translate.use('en-US'))
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('Manage files')
    expect(component.displayName(skill)).toBe('Data summary')
    expect(component.skillSummary(skill)).toBe('Summarize reports')
    expect(component.formatStat(12000)).toBe('12K')
  })

  it('offers installation actions without empty tree and editor panes before the first skill', async () => {
    const { fixture, workbench } = await setup([])
    expect(workbench).toBeUndefined()
    expect(fixture.nativeElement.querySelectorAll('section[role=status] .grid button[z-button]')).toHaveLength(3)
  })

  it('renders the skill document without YAML and restores a filtered list after clearing a search', async () => {
    const { fixture, component, skillPackageService, workbench } = await setup()
    expect(workbench).toBeUndefined()
    expect(component.activeSkill()?.id).toBe('skill-1')
    expect(skillPackageService.getAllByWorkspace).toHaveBeenCalledWith('workspace-1', {
      relations: ['skillIndex', 'skillIndex.repository']
    })
    expect(skillPackageService.getFile).toHaveBeenCalledWith('workspace-1', 'skill-1', 'SKILL.md')
    expect(fixture.nativeElement.querySelector('markdown').textContent).toContain('# Read me')
    expect(fixture.nativeElement.querySelector('markdown').textContent).not.toContain('name: initial')
    component.search.set('custom')
    fixture.detectChanges()
    expect(component.activeSkill()?.id).toBe('skill-2')
    component.search.set('no matching skill')
    fixture.detectChanges()
    expect(component.activeSkill()).toBeNull()
    fixture.nativeElement.querySelector('z-empty button').click()
    fixture.detectChanges()
    expect(component.filteredSkills()).toHaveLength(2)
  })

  it('does not show YAML block indicators in the list summary', async () => {
    const { component } = await setup()
    const skill = createRepositorySkill()
    expect(component.skillSummary({ ...skill, metadata: { ...skill.metadata, summary: { en_US: '|-' } } })).toBe(
      'analysis'
    )
  })

  it('falls back to the summary if the document is missing', async () => {
    const { fixture } = await setup(undefined, { readFailure: true })
    expect(fixture.nativeElement.querySelector('xp-skill-readme').textContent).toContain(
      'Analyze unfamiliar repositories.'
    )
  })

  it('distinguishes repository indexes from direct GitHub and local uploads', () => {
    expect(skillSource(createRepositorySkill())).toBe('repository')
    const skill = createLocalSkill()
    expect(skillSource(skill)).toBe('local')
    skill.metadata.provenance = { sourceProvider: 'github' }
    expect(skillSource(skill)).toBe('github')
    expect(readmeBody('---\r\nname: x\r\n---\r\n# Title')).toBe('# Title')
    expect(readmeBody('one\n---\ntwo\n---\nthree')).toBe('one\n---\ntwo\n---\nthree')
  })

  it('limits select all to visible matches and clears old selections after filtering', async () => {
    const { component, fixture } = await setup()
    component.batch.set(true)
    component.search.set('analysis')
    component.setAllSkillSelection(true)
    expect([...component.selectedSkillIds()]).toEqual(['skill-1'])
    expect(component.allSelected()).toBe(true)
    component.search.set('')
    expect(component.selectedSkillIds().size).toBe(0)
    component.setSkillSelection('skill-1', true)
    expect(component.partialSelected()).toBe(true)
    component.filter.set('local')
    expect(component.selectedSkills()).toHaveLength(0)
    component.setAllSkillSelection(true)
    expect([...component.selectedSkillIds()]).toEqual(['skill-2'])
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('xp-skill-readme')).toBeNull()
  })

  it('waits for all deletions, refreshes once and keeps only failures selected for retry', async () => {
    const { component, fixture, dialog, skillPackageService, toastr } = await setup()
    component.batch.set(true)
    component.setAllSkillSelection(true)
    dialog.open.mockReturnValueOnce({ close: jest.fn(), closed: of(true) })
    const pending = new Subject<null>()
    skillPackageService.uninstallPackageInWorkspace
      .mockReturnValueOnce(throwError(() => new Error('Cannot delete skill-1')))
      .mockReturnValueOnce(pending)
    skillPackageService.getAllByWorkspace.mockReturnValueOnce(of({ items: [createRepositorySkill()] }))

    component.deleteSelectedSkills()
    expect(component.loading()).toBe(true)
    expect(skillPackageService.getAllByWorkspace).toHaveBeenCalledTimes(1)
    pending.next(null)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()

    expect(skillPackageService.getAllByWorkspace).toHaveBeenCalledTimes(2)
    expect(component.skills().map((skill) => skill.id)).toEqual(['skill-1'])
    expect([...component.selectedSkillIds()]).toEqual(['skill-1'])
    expect(component.managing()).toBe(true)
    expect(component.loading()).toBe(false)
    expect(toastr.danger).toHaveBeenCalled()
    expect(toastr.success).not.toHaveBeenCalled()

    dialog.open.mockReturnValueOnce({ close: jest.fn(), closed: of(true) })
    skillPackageService.getAllByWorkspace.mockReturnValueOnce(of({ items: [] }))
    component.deleteSelectedSkills()
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(skillPackageService.uninstallPackageInWorkspace).toHaveBeenCalledTimes(3)
    expect(skillPackageService.uninstallPackageInWorkspace).toHaveBeenLastCalledWith('workspace-1', 'skill-1')
    expect(component.skills()).toEqual([])
    expect(component.managing()).toBe(false)
  })

  it('opens a card in detail view without starting the file editor', async () => {
    const { component, fixture } = await setup()
    component.view.set('grid')
    fixture.detectChanges()
    const cards = fixture.nativeElement.querySelectorAll('z-card')
    expect(cards).toHaveLength(2)
    cards[1].querySelector('button').click()
    fixture.detectChanges()
    expect(component.activeSkillId()).toBe('skill-2')
    expect(component.view()).toBe('list')
    expect(component.showFiles()).toBe(false)
  })

  it('uses the shared editor on demand and guards return without losing filters', async () => {
    const { component, fixture } = await setup()
    component.filter.set('repository')
    component.search.set('analysis')
    component.openFiles(createRepositorySkill())
    fixture.detectChanges()
    const workbench = fixture.debugElement.query(By.directive(FileWorkbenchComponent)).componentInstance
    expect(workbench.rootId).toBe('skill-1')
    expect(workbench.rootLabel).toBe('Analyze New Repo')
    expect(workbench.layout).toBe('editor')
    expect(workbench.fileSaver).toBe(component.saveActiveSkillFile)
    workbench.guardDirtyBefore.mockResolvedValueOnce(false)
    await component.backToSkills()
    expect(component.showFiles()).toBe(true)
    await component.backToSkills()
    expect(component.showFiles()).toBe(false)
    expect(component.filter()).toBe('repository')
    expect(component.search()).toBe('analysis')
  })

  it('keeps the current editor and filters mounted on a same-workspace refresh', async () => {
    const { component, workspace, fixture } = await setup()
    component.search.set('analysis')
    component.openFiles(createRepositorySkill())
    fixture.detectChanges()
    const editor = component.fileWorkbench()
    expect(editor).toBeTruthy()
    workspace.set({ ...workspace() })
    fixture.detectChanges()
    expect(component.fileWorkbench()).toBe(editor)
    expect(component.search()).toBe('analysis')
    workspace.set({ id: 'workspace-2' })
    fixture.detectChanges()
    expect(component.showFiles()).toBe(false)
    expect(component.search()).toBe('')
  })

  it('waits for the file editor before allowing a workspace navigation', async () => {
    const { component, fixture } = await setup()
    expect(await component.confirmLeave()).toBe(true)
    component.openFiles(createRepositorySkill())
    fixture.detectChanges()
    const editor = fixture.debugElement.query(By.directive(FileWorkbenchComponent)).componentInstance
    editor.guardDirtyBefore.mockResolvedValueOnce(false)
    expect(await component.confirmLeave()).toBe(false)
    expect(component.fileWorkbench()).toBe(editor)
    expect(await component.confirmLeave()).toBe(true)
  })

  it('preserves a cancelled draft on external workspace changes without sending it to the new workspace', async () => {
    const { component, fixture, workspace, skillPackageService } = await setup()
    component.openFiles(createRepositorySkill())
    fixture.detectChanges()
    const editor = fixture.debugElement.query(By.directive(FileWorkbenchComponent)).componentInstance
    editor.dirty.set(true)
    editor.guardDirtyBefore.mockResolvedValueOnce(false)
    workspace.set({ id: 'workspace-2' })
    fixture.detectChanges()
    await fixture.whenStable()

    expect(editor.guardDirtyBefore).toHaveBeenCalledTimes(1)
    expect(component.fileWorkbench()).toBe(editor)
    expect(component.activeSkill()).toBeNull()
    expect(() => editor.fileSaver('SKILL.md', 'draft')).toThrow()
    expect(skillPackageService.saveFile).not.toHaveBeenCalled()
  })

  it('clears the old list and preview while switching workspaces, including failure and retry', async () => {
    const { component, fixture, workspace, skillPackageService } = await setup()
    const pending = new Subject<{ items: ISkillPackage[] }>()
    skillPackageService.getAllByWorkspace
      .mockReturnValueOnce(pending)
      .mockReturnValueOnce(of({ items: [createLocalSkill('new-skill')] }))
    skillPackageService.getFile.mockClear()
    workspace.set({ id: 'workspace-2' })
    fixture.detectChanges()
    expect(component.skills()).toEqual([])
    expect(component.activeSkill()).toBeNull()
    expect(fixture.nativeElement.querySelector('xp-skill-readme')).toBeNull()
    pending.error(new Error('list unavailable'))
    await fixture.whenStable()
    fixture.detectChanges()
    expect(component.skills()).toEqual([])
    expect(skillPackageService.getFile).not.toHaveBeenCalled()

    fixture.nativeElement.querySelector('z-empty button').click()
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(component.activeSkillId()).toBe('new-skill')
    expect(skillPackageService.getFile).toHaveBeenCalledWith('workspace-2', 'new-skill', 'SKILL.md')
  })

  it('guards skill switches through the shared workbench', async () => {
    const { component, fixture } = await setup()
    component.openFiles(createRepositorySkill())
    fixture.detectChanges()
    const workbench = fixture.debugElement.query(By.directive(FileWorkbenchComponent)).componentInstance
    await component.activateSkill(createLocalSkill())
    expect(workbench.guardDirtyBefore).toHaveBeenCalled()
    expect(component.activeSkill()?.id).toBe('skill-2')
  })

  it('withdraws authoring actions and all file writers on permission revocation', async () => {
    const { fixture, component, canWriteWorkspace, dialog, skillPackageService } = await setup()
    component.openFiles(createRepositorySkill())
    fixture.detectChanges()
    canWriteWorkspace.set(false)
    fixture.detectChanges()
    const workbench = fixture.debugElement.query(By.directive(FileWorkbenchComponent)).componentInstance
    expect(workbench.fileSaver).toBeNull()
    expect(workbench.fileUploader).toBeNull()
    expect(workbench.fileDeleter).toBeNull()
    expect(workbench.fileDownloader).toBe(component.downloadActiveSkillFile)
    await component.backToSkills()
    component.install('local')
    component.install('github')
    component.install('repository')
    component.deleteSkill(createRepositorySkill())
    component.batch.set(true)
    component.setAllSkillSelection(true)
    component.deleteSelectedSkills()
    expect(component.managing()).toBe(false)
    expect(dialog.open).not.toHaveBeenCalled()
    expect(skillPackageService.uninstallPackageInWorkspace).not.toHaveBeenCalled()
  })

  it('renders local upload fallbacks when repository metadata is missing', async () => {
    const { component, fixture } = await setup()

    expect(component.publisherLabel(createLocalSkill())).toBe('Workspace Owner')
    expect(component.repositoryLabel(createLocalSkill())).toBeTruthy()
    expect(fixture.nativeElement.textContent).toContain('Custom Skill')
  })

  it('downloads a skill package zip from the card action', async () => {
    const originalCreateObjectURL = URL.createObjectURL
    const originalRevokeObjectURL = URL.revokeObjectURL
    const createObjectURL = jest.fn(() => 'blob:skill-package')
    const revokeObjectURL = jest.fn()
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: createObjectURL
    })
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: revokeObjectURL
    })
    const click = jest.fn()
    const appendChild = jest.spyOn(document.body, 'appendChild')
    const removeChild = jest.spyOn(document.body, 'removeChild')
    const originalCreateElement = document.createElement.bind(document)
    const createElement = jest.spyOn(document, 'createElement')
    createElement.mockImplementation((tagName: string, options?: ElementCreationOptions) => {
      const element = originalCreateElement(tagName, options)
      if (tagName.toLowerCase() === 'a') {
        Object.defineProperty(element, 'click', {
          configurable: true,
          value: click
        })
      }
      return element
    })

    try {
      const { component, skillPackageService } = await setup()

      await component.downloadSkillPackage(createRepositorySkill())

      expect(skillPackageService.downloadPackage).toHaveBeenCalledWith('workspace-1', 'skill-1')
      expect(createObjectURL).toHaveBeenCalledWith(expect.any(Blob))
      expect(click).toHaveBeenCalled()
      expect(appendChild).toHaveBeenCalledWith(expect.any(HTMLAnchorElement))
      expect(removeChild).toHaveBeenCalledWith(expect.any(HTMLAnchorElement))
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:skill-package')
    } finally {
      createElement.mockRestore()
      appendChild.mockRestore()
      removeChild.mockRestore()
      if (typeof originalCreateObjectURL === 'function') {
        Object.defineProperty(URL, 'createObjectURL', {
          configurable: true,
          value: originalCreateObjectURL
        })
      } else {
        Reflect.deleteProperty(URL, 'createObjectURL')
      }
      if (typeof originalRevokeObjectURL === 'function') {
        Object.defineProperty(URL, 'revokeObjectURL', {
          configurable: true,
          value: originalRevokeObjectURL
        })
      } else {
        Reflect.deleteProperty(URL, 'revokeObjectURL')
      }
    }
  })

  it('processes each assistant skill refresh event once', async () => {
    const workspaceSkillRefresh = signal<ReturnType<XpertAssistantFacade['workspaceSkillRefresh']>>(null)
    const { fixture, skillPackageService, workspace } = await setup(undefined, {
      assistantFacade: {
        workspaceSkillRefresh: workspaceSkillRefresh.asReadonly()
      } as Partial<XpertAssistantFacade>
    })

    expect(skillPackageService.getAllByWorkspace).toHaveBeenCalledTimes(1)

    workspaceSkillRefresh.set({
      workspaceId: 'workspace-1',
      skillId: 'skill-1',
      operation: 'created',
      nonce: 1
    })
    fixture.detectChanges()
    await fixture.whenStable()

    expect(skillPackageService.getAllByWorkspace).toHaveBeenCalledTimes(2)

    workspace.set({ id: 'workspace-1' })
    fixture.detectChanges()
    await fixture.whenStable()

    expect(skillPackageService.getAllByWorkspace).toHaveBeenCalledTimes(2)

    workspaceSkillRefresh.set({
      workspaceId: 'workspace-1',
      skillId: 'skill-1',
      operation: 'created',
      nonce: 2
    })
    fixture.detectChanges()
    await fixture.whenStable()

    expect(skillPackageService.getAllByWorkspace).toHaveBeenCalledTimes(3)
  })
})
