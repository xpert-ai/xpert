import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { TranslateModule } from '@ngx-translate/core'
import { FileViewerComponent, inferMarkdownPreviewSelection } from './viewer.component'

jest.mock('@xpert-ai/headless-ui', () => {
  const { Component, Directive, EventEmitter, inject, Input, Output, ViewContainerRef } =
    jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'xp-spin',
    template: ''
  })
  class XpSpinComponent {}

  @Directive({
    standalone: true,
    selector: '[zTooltip]'
  })
  class ZardTooltipDirective {
    @Input() zTooltip?: unknown
    @Input() zPosition?: string
  }

  @Component({
    standalone: true,
    selector: 'button[z-button], z-button, a[z-button]',
    template: '<ng-content />'
  })
  class ZardButtonComponent {
    @Input() zType?: unknown
    @Input() zSize?: unknown
    @Input() zShape?: unknown
    @Input() zFull?: unknown
    @Input() zLoading?: unknown
    @Input() zDisabled?: unknown
  }

  @Directive({
    standalone: true,
    selector: '[z-menu]',
    host: { '(click)': 'open()' }
  })
  class ZardMenuDirective {
    @Input() zMenuTriggerFor?: unknown
    @Input() zPlacement?: string
    private readonly container = inject(ViewContainerRef)

    open() {
      this.container.clear()
      this.container.createEmbeddedView(this.zMenuTriggerFor)
    }
  }

  @Directive({ standalone: true, selector: '[z-menu-content]' })
  class ZardMenuContentDirective {}

  @Directive({
    standalone: true,
    selector: '[z-menu-item]',
    host: { '(click)': 'activate()' }
  })
  class ZardMenuItemDirective {
    @Input() zDisabled?: boolean
    @Output() menuItemTriggered = new EventEmitter<void>()

    activate() {
      if (!this.zDisabled) this.menuItemTriggered.emit()
    }
  }

  return {
    XpI18nPipe: jest.requireActual('@xpert-ai/headless-ui').XpI18nPipe,
    ZardSegmentedComponent: jest.requireActual('@xpert-ai/headless-ui').ZardSegmentedComponent,
    ZardIconComponent: jest.requireActual('@xpert-ai/headless-ui').ZardIconComponent,
    XpSpinComponent,
    ZardButtonComponent,
    ZardMenuImports: [ZardMenuDirective, ZardMenuContentDirective, ZardMenuItemDirective],
    ZardTooltipImports: [ZardTooltipDirective]
  }
})

jest.mock('ngx-markdown', () => {
  const { Component, Input, NgModule } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'markdown',
    template: ''
  })
  class MarkdownComponent {
    @Input() data?: string
  }

  @NgModule({
    imports: [MarkdownComponent],
    exports: [MarkdownComponent]
  })
  class MarkdownModule {}

  return {
    MarkdownModule,
    MarkdownComponent
  }
})

jest.mock('../editor/editor.component', () => {
  const { Component, Input, Output, EventEmitter } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'xp-file-editor',
    template: ''
  })
  class FileEditorComponent {
    @Input() editable?: boolean
    @Input() comfortable?: boolean
    @Input() lineNumbers?: boolean
    @Input() wordWrap?: boolean
    @Input() fileName?: string
    @Input() content?: string
    @Input() referenceable?: boolean
    @Output() contentChange = new EventEmitter()
    @Output() referenceSelection = new EventEmitter()
    @Output() selectionChange = new EventEmitter()
  }

  return {
    FileEditorComponent
  }
})

jest.mock('../markdown-editor/markdown-editor.component', () => {
  const { Component, Input, Output, EventEmitter } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'xp-markdown-editor',
    template: ''
  })
  class MarkdownEditorComponent {
    @Input() content?: string
    @Input() placeholder?: string
    @Output() contentChange = new EventEmitter<string>()
    readonly flushChanges = jest.fn()
  }

  return {
    MarkdownEditorComponent
  }
})

jest.mock('../docx-editor/docx-editor.component', () => {
  const { Component, Input, Output, EventEmitter } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'xp-docx-editor',
    template: ''
  })
  class DocxEditorComponent {
    @Input() documentBuffer?: ArrayBuffer | null
    @Input() fileName?: string
    @Input() editable?: boolean
    @Output() dirtyChange = new EventEmitter<boolean>()
    @Output() saveRequest = new EventEmitter<File>()
    @Output() editorError = new EventEmitter<Error>()

    save() {
      return Promise.resolve(null)
    }

    reload() {
      return undefined
    }
  }

  return {
    DocxEditorComponent
  }
})

jest.mock('../preview/file-preview-content.component', () => {
  const { Component, Input, Output, EventEmitter } = jest.requireActual('@angular/core')

  @Component({
    standalone: true,
    selector: 'xp-file-preview-content',
    template: ''
  })
  class FilePreviewContentComponent {
    @Input() previewKind?: unknown
    @Input() content?: string | null
    @Input() documentBlob?: Blob | null
    @Input() downloadable?: boolean
    @Input() error?: string | null
    @Input() filePath?: string | null
    @Input() fileName?: string
    @Input() loading?: boolean
    @Input() referenceable?: boolean
    @Input() spreadsheet?: unknown
    @Input() url?: string | null
    @Input() htmlInspectMode?: boolean
    @Output() download = new EventEmitter<void>()
    @Output() fileElementReference = new EventEmitter()
    @Output() htmlInspectModeChange = new EventEmitter<boolean>()
    @Output() referenceSelection = new EventEmitter()
  }

  return {
    FilePreviewContentComponent
  }
})

describe('FileViewerComponent', () => {
  beforeEach(async () => {
    TestBed.resetTestingModule()
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), FileViewerComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    }).compileComponents()
  })

  afterEach(() => {
    TestBed.resetTestingModule()
    jest.clearAllMocks()
  })

  function remoteMarkdown(url = '/artifact-preview/v1') {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', '交付说明.md')
    fixture.componentRef.setInput('file', { filePath: '交付说明.md', mimeType: 'text/markdown', fileUrl: url })
    fixture.componentRef.setInput('markdown', true)
    fixture.componentRef.setInput('readable', false)
    fixture.componentRef.setInput('editable', false)
    fixture.componentRef.setInput('downloadable', true)
    fixture.detectChanges()
    return fixture
  }

  it('loads URL-only Markdown and renders preview and source without granting edit access', async () => {
    const fixture = remoteMarkdown()
    const http = TestBed.inject(HttpTestingController)
    expect(fixture.debugElement.query(By.css('xp-spin'))).not.toBeNull()
    http.expectOne('/artifact-preview/v1').flush('# 已保存版本\n\n中文正文')
    await fixture.whenStable()
    fixture.detectChanges()
    expect(fixture.debugElement.query(By.css('markdown')).componentInstance.data).toBe('# 已保存版本\n\n中文正文')
    expect(fixture.nativeElement.textContent).not.toContain('This file cannot be previewed here')
    expect(fixture.componentInstance.editable()).toBe(false)
    fixture.componentInstance.updatePreviewMode('code')
    fixture.detectChanges()
    expect(fixture.debugElement.query(By.css('xp-file-editor')).componentInstance.content).toBe(
      '# 已保存版本\n\n中文正文'
    )
    http.verify()
  })

  it('shows a load error instead of a binary-format error and retries the preview', async () => {
    const fixture = remoteMarkdown()
    const http = TestBed.inject(HttpTestingController)
    http.expectOne('/artifact-preview/v1').flush('expired', { status: 403, statusText: 'Forbidden' })
    await fixture.whenStable()
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('XP.Files.LoadFileFailed')
    expect(fixture.nativeElement.textContent).not.toContain('This file is not a text-based format')
    const refresh = jest.fn()
    fixture.componentInstance.refresh.subscribe(refresh)
    const buttons = fixture.debugElement.queryAll(By.css('[role="alert"] button'))
    buttons[0].nativeElement.click()
    expect(refresh).toHaveBeenCalledTimes(1)
    fixture.detectChanges()
    http.expectOne('/artifact-preview/v1').flush('# refreshed')
    await fixture.whenStable()
    fixture.detectChanges()
    expect(fixture.debugElement.query(By.css('markdown')).componentInstance.data).toBe('# refreshed')
    http.verify()
  })

  it('ignores stale URL text after switching to another Markdown artifact', async () => {
    const fixture = remoteMarkdown()
    const http = TestBed.inject(HttpTestingController)
    const old = http.expectOne('/artifact-preview/v1')
    fixture.componentRef.setInput('file', {
      filePath: 'new.md',
      mimeType: 'text/markdown',
      fileUrl: '/artifact-preview/new'
    })
    fixture.componentRef.setInput('filePath', 'new.md')
    fixture.detectChanges()
    http.expectOne('/artifact-preview/new').flush('# new')
    await fixture.whenStable()
    old.flush('# stale')
    await fixture.whenStable()
    fixture.detectChanges()
    expect(fixture.debugElement.query(By.css('markdown')).componentInstance.data).toBe('# new')
    http.verify()
  })

  it('prefers an existing workspace draft and does not replace it with signed URL text', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'draft.md')
    fixture.componentRef.setInput('file', { filePath: 'draft.md', fileUrl: '/artifact-preview/draft' })
    fixture.componentRef.setInput('markdown', true)
    fixture.componentRef.setInput('readable', true)
    fixture.componentRef.setInput('content', '# local unsaved draft')
    fixture.detectChanges()
    expect(fixture.debugElement.query(By.css('markdown')).componentInstance.data).toBe('# local unsaved draft')
    TestBed.inject(HttpTestingController).expectNone('/artifact-preview/draft')
  })

  it('emits file references for readable files and enables selection references after switching to code mode', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'src/app.ts')
    fixture.componentRef.setInput('content', 'const x = 1\nconst y = 2\n')
    fixture.componentRef.setInput('readable', true)
    fixture.componentRef.setInput('referenceable', true)
    fixture.detectChanges()

    const component = fixture.componentInstance
    const fileReferences: number[] = []
    component.referenceFile.subscribe(() => fileReferences.push(1))
    component.updatePreviewMode('code')

    expect(component.canReferenceFile()).toBe(true)
    expect(component.editorReferenceable()).toBe(true)

    component.emitFileReference()

    expect(fileReferences).toEqual([1])
  })

  it('emits file references for non-readable files without enabling selection references', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'screenshots/home.png')
    fixture.componentRef.setInput('readable', false)
    fixture.componentRef.setInput('referenceable', true)
    fixture.detectChanges()

    const component = fixture.componentInstance
    const fileReferences: number[] = []
    component.referenceFile.subscribe(() => fileReferences.push(1))

    expect(component.canReferenceFile()).toBe(true)
    expect(component.editorReferenceable()).toBe(false)

    component.emitFileReference()

    expect(fileReferences).toEqual([1])
  })

  it('emits sidebar toggle clicks and updates the desktop toggle icon', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('sideMenuToggleVisible', true)
    fixture.componentRef.setInput('sideMenuVisible', true)
    fixture.detectChanges()

    const toggles: number[] = []
    fixture.componentInstance.sideMenuToggle.subscribe(() => toggles.push(1))

    const button = fixture.debugElement.query(By.css('[data-sidebar-toggle-button="viewer"]'))
    expect(button).not.toBeNull()
    expect(button.nativeElement.querySelector('z-icon')?.getAttribute('zType')).toBe('huge-panel-close')
    ;(button.nativeElement as HTMLButtonElement).click()
    expect(toggles).toEqual([1])

    fixture.componentRef.setInput('sideMenuVisible', false)
    fixture.detectChanges()

    expect(button.nativeElement.querySelector('z-icon')?.getAttribute('zType')).toBe('huge-panel-open')
  })

  it('emits refresh requests from the header control', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'README.md')
    fixture.detectChanges()
    fixture.nativeElement.querySelector('[data-file-actions="viewer"]').click()
    fixture.detectChanges()

    const refreshes: number[] = []
    fixture.componentInstance.refresh.subscribe(() => refreshes.push(1))

    const button = fixture.debugElement.query(By.css('[data-refresh-button="viewer"]'))
    expect(button).not.toBeNull()
    ;(button.nativeElement as HTMLButtonElement).click()
    expect(refreshes).toEqual([1])
  })

  it('sets the full file path as the header path tooltip title', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'docs/architecture/long-file-name.md')
    fixture.detectChanges()

    const pathLabel = fixture.debugElement.query(By.css('[data-file-path-label="viewer"]'))

    expect(pathLabel).not.toBeNull()
    expect((pathLabel.nativeElement as HTMLElement).getAttribute('title')).toBe('docs/architecture/long-file-name.md')
  })

  it('shows save and discard actions only in edit mode', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'README.md')
    fixture.componentRef.setInput('dirty', true)
    fixture.componentRef.setInput('mode', 'view')
    fixture.detectChanges()
    fixture.nativeElement.querySelector('[data-file-actions="viewer"]').click()
    fixture.detectChanges()

    expect(fixture.debugElement.query(By.css('[data-discard-button="viewer"]'))).toBeNull()
    expect(fixture.debugElement.query(By.css('[data-save-button="viewer"]'))).toBeNull()

    fixture.componentRef.setInput('mode', 'edit')
    fixture.detectChanges()

    expect(fixture.debugElement.query(By.css('[data-discard-button="viewer"]'))).not.toBeNull()
    expect(fixture.debugElement.query(By.css('[data-save-button="viewer"]'))).not.toBeNull()
  })

  it('shows the file name once alongside its parent directories', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'docs/architecture/README.md')
    fixture.detectChanges()

    const fileName = fixture.nativeElement.querySelector('[data-file-name="viewer"]')
    const pathLabel = fixture.nativeElement.querySelector('[data-file-path-label="viewer"]')
    expect(fileName.textContent.trim()).toBe('README.md')
    expect(pathLabel.textContent).toContain('docs')
    expect(pathLabel.textContent).toContain('architecture')
    expect(pathLabel.textContent.match(/README.md/g)).toHaveLength(1)
  })

  it('disables the inline selection action in markdown preview while keeping full-file references', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'README.md')
    fixture.componentRef.setInput('content', '# Title\n')
    fixture.componentRef.setInput('readable', true)
    fixture.componentRef.setInput('referenceable', true)
    fixture.componentRef.setInput('markdown', true)
    fixture.detectChanges()

    const component = fixture.componentInstance

    expect(component.canReferenceFile()).toBe(true)
    expect(component.editorReferenceable()).toBe(false)
  })

  it('uses the enhanced preview path for html files in view mode', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'index.html')
    fixture.componentRef.setInput('content', '<!doctype html><html><body>Preview</body></html>')
    fixture.componentRef.setInput('readable', true)
    fixture.detectChanges()

    const component = fixture.componentInstance

    expect(component.previewKind()).toBe('html')
    expect(component.canTogglePreview()).toBe(true)
    expect(component.showEnhancedPreview()).toBe(true)
    expect(component.htmlPreviewReferenceable()).toBe(false)

    component.updatePreviewMode('code')

    expect(component.isPreviewMode()).toBe(false)
  })

  it('enables html element references only for readable html preview mode', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'index.html')
    fixture.componentRef.setInput('content', '<!doctype html><html><body>Preview</body></html>')
    fixture.componentRef.setInput('readable', true)
    fixture.componentRef.setInput('referenceable', true)
    fixture.detectChanges()

    const component = fixture.componentInstance
    expect(component.htmlPreviewReferenceable()).toBe(true)
    expect(component.previewContentReferenceable()).toBe(true)

    component.updatePreviewMode('code')

    expect(component.htmlPreviewReferenceable()).toBe(false)
  })

  it('shows the html inspect button in preview mode and passes inspect mode to preview content', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'index.html')
    fixture.componentRef.setInput('content', '<!doctype html><html><body><button>Preview</button></body></html>')
    fixture.componentRef.setInput('readable', true)
    fixture.componentRef.setInput('referenceable', true)
    fixture.detectChanges()
    fixture.nativeElement.querySelector('[data-file-actions="viewer"]').click()
    fixture.detectChanges()

    const component = fixture.componentInstance
    const button = fixture.debugElement.query(By.css('[data-html-inspect-button="viewer"]'))
    const preview = fixture.debugElement.query(By.css('xp-file-preview-content'))
    expect(component.canInspectHtmlPreview()).toBe(true)
    expect(button).not.toBeNull()
    expect(button.nativeElement.querySelector('z-icon[zType="huge-check"]')).toBeNull()
    expect(preview.componentInstance.htmlInspectMode).toBe(false)
    ;(button.nativeElement as HTMLButtonElement).click()
    fixture.detectChanges()

    expect(component.htmlInspectMode()).toBe(true)
    expect(button.nativeElement.querySelector('z-icon[zType="huge-check"]')).not.toBeNull()
    expect(preview.componentInstance.htmlInspectMode).toBe(true)

    preview.componentInstance.htmlInspectModeChange.emit(false)
    fixture.detectChanges()

    expect(component.htmlInspectMode()).toBe(false)

    component.toggleHtmlInspectMode()
    expect(component.htmlInspectMode()).toBe(true)

    fixture.componentRef.setInput('filePath', 'other.html')
    fixture.detectChanges()

    expect(component.htmlInspectMode()).toBe(false)

    component.toggleHtmlInspectMode()
    expect(component.htmlInspectMode()).toBe(true)

    component.updatePreviewMode('code')
    fixture.detectChanges()

    expect(component.htmlInspectMode()).toBe(false)
    expect(fixture.debugElement.query(By.css('[data-html-inspect-button="viewer"]'))).toBeNull()
  })

  function richMarkdown(content: string) {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'SKILL.md')
    fixture.componentRef.setInput('surface', 'editor')
    fixture.componentRef.setInput('content', content)
    fixture.componentRef.setInput('markdown', true)
    fixture.componentRef.setInput('readable', true)
    fixture.componentRef.setInput('editable', true)
    fixture.componentRef.setInput('mode', 'edit')
    fixture.componentInstance.sourceEditing.set(false)
    fixture.detectChanges()
    const editor = fixture.debugElement.query(By.css('xp-markdown-editor')).componentInstance
    return { fixture, editor }
  }

  it.each(['preview', 'source'])('keeps pending rich text when switching immediately to %s', async (target) => {
    const header = '---\nname: test\n---\n'
    const { fixture, editor } = richMarkdown(header + '# Original')
    const events: string[] = []
    fixture.componentInstance.contentChange.subscribe((text) => {
      events.push(text)
      fixture.componentRef.setInput('content', text)
    })
    fixture.componentInstance.mode.subscribe((mode) => events.push(mode))
    editor.flushChanges.mockImplementation(() => editor.contentChange.emit('# Latest'))
    if (target === 'preview') {
      await fixture.componentInstance.requestMode('view')
    } else {
      fixture.nativeElement.querySelector('[data-file-actions="viewer"]').click()
      fixture.detectChanges()
      const toggle = fixture.debugElement
        .queryAll(By.css('[z-menu-item]'))
        .find((item) => item.nativeElement.textContent.includes('XP.Chat.Code'))
      expect(toggle).toBeDefined()
      toggle!.nativeElement.click()
    }
    fixture.detectChanges()
    if (target === 'preview') {
      expect(events).toEqual([header + '# Latest', 'view'])
      expect(fixture.debugElement.query(By.css('markdown')).componentInstance.data).toBe('# Latest')
    } else {
      expect(fixture.debugElement.query(By.css('xp-file-editor')).componentInstance.content).toBe(header + '# Latest')
    }
  })

  it.each(['\n', '\r\n'])('separates the first body from a YAML-only file using %j', (eol) => {
    const header = ['\uFEFF---', 'name: demo', '---'].join(eol)
    const { fixture, editor } = richMarkdown(header)
    const changes: string[] = []
    fixture.componentInstance.contentChange.subscribe((text) => changes.push(text))
    editor.contentChange.emit('')
    editor.contentChange.emit('# Intro')
    expect(changes).toEqual([header, header + eol + '# Intro'])
    fixture.componentRef.setInput('content', changes[1])
    fixture.detectChanges()
    expect(fixture.componentInstance.markdownParts().body).toBe('# Intro')
  })

  it('does not swallow the first section of Markdown after an empty YAML block', () => {
    const { editor } = richMarkdown('---\n---\n# Heading\n---\nBody')
    expect(editor.content).toBe('# Heading\n---\nBody')
  })

  it('previews the Markdown body and keeps the exact YAML prefix when switching editors', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    const header = '\uFEFF---\r\nname: example\r\ndescription: |-\r\n  Text\r\n---\r\n'
    fixture.componentRef.setInput('filePath', 'SKILL.md')
    fixture.componentRef.setInput('surface', 'editor')
    fixture.componentRef.setInput('content', header + '# Intro')
    fixture.componentRef.setInput('readable', true)
    fixture.componentRef.setInput('editable', true)
    fixture.componentRef.setInput('markdown', true)
    fixture.detectChanges()

    expect(fixture.debugElement.query(By.css('markdown')).componentInstance.data).toBe('# Intro')
    expect(fixture.nativeElement.textContent).not.toContain('name: example')
    fixture.nativeElement.querySelector('button[aria-expanded="false"]').click()
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('name: example')
    fixture.componentRef.setInput('mode', 'edit')
    fixture.detectChanges()
    expect(fixture.debugElement.query(By.css('xp-file-editor')).componentInstance.content).toBe(header + '# Intro')
    expect(fixture.nativeElement.querySelector('footer [data-save-button]')).toBeTruthy()
    fixture.componentInstance.sourceEditing.set(false)
    fixture.detectChanges()
    const editor = fixture.debugElement.query(By.css('xp-markdown-editor')).componentInstance
    expect(editor.content).toBe('# Intro')
    const change = jest.fn()
    fixture.componentInstance.contentChange.subscribe(change)
    editor.contentChange.emit('# New')
    expect(change).toHaveBeenCalledWith(header + '# New')

    fixture.componentRef.setInput('filePath', 'other.md')
    fixture.componentRef.setInput('content', '---\nUnclosed header')
    fixture.detectChanges()
    expect(fixture.componentInstance.sourceEditing()).toBe(true)
    expect(fixture.componentInstance.metadataExpanded()).toBe(false)
    expect(fixture.componentInstance.markdownParts().body).toBe('---\nUnclosed header')
  })

  it('removes the editor and write actions when a file becomes read-only', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('surface', 'editor')
    fixture.componentRef.setInput('filePath', 'SKILL.md')
    fixture.componentRef.setInput('readable', true)
    fixture.componentRef.setInput('markdown', true)
    fixture.componentRef.setInput('editable', true)
    fixture.componentRef.setInput('mode', 'edit')
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('z-segmented')).toBeTruthy()
    fixture.componentRef.setInput('editable', false)
    fixture.detectChanges()
    expect(fixture.nativeElement.querySelector('z-segmented, [data-save-button], [data-discard-button]')).toBeNull()
    expect(fixture.debugElement.query(By.css('xp-file-editor'))?.componentInstance.editable).toBeFalsy()
  })

  it('uses the visual Markdown editor in edit mode and emits its latest content', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'README.md')
    fixture.componentRef.setInput('content', '# Title\n')
    fixture.componentRef.setInput('readable', true)
    fixture.componentRef.setInput('editable', true)
    fixture.componentRef.setInput('referenceable', true)
    fixture.componentRef.setInput('markdown', true)
    fixture.componentRef.setInput('mode', 'edit')
    fixture.detectChanges()

    const markdownEditor = fixture.debugElement.query(By.css('xp-markdown-editor'))
    const contentChanges: string[] = []
    fixture.componentInstance.contentChange.subscribe((content) => contentChanges.push(content))

    expect(markdownEditor).not.toBeNull()
    expect(markdownEditor.componentInstance.content).toBe('# Title\n')
    expect(fixture.componentInstance.editorReferenceable()).toBe(false)

    markdownEditor.componentInstance.contentChange.emit('# Updated title\n')

    expect(contentChanges).toEqual(['# Updated title\n'])
  })

  it('mounts the DOCX editor in edit mode and forwards editor events', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'proposal.docx')
    fixture.componentRef.setInput('editable', true)
    fixture.componentRef.setInput('docx', true)
    fixture.componentRef.setInput('documentBuffer', new ArrayBuffer(8))
    fixture.componentRef.setInput('mode', 'edit')
    fixture.detectChanges()

    const docxEditor = fixture.debugElement.query(By.css('xp-docx-editor'))
    const dirtyChanges: boolean[] = []
    const savedFiles: File[] = []
    const errors: Error[] = []
    fixture.componentInstance.documentDirtyChange.subscribe((dirty) => dirtyChanges.push(dirty))
    fixture.componentInstance.documentSave.subscribe((file) => savedFiles.push(file))
    fixture.componentInstance.documentError.subscribe((error) => errors.push(error))

    expect(docxEditor).not.toBeNull()
    expect(docxEditor.componentInstance.fileName).toBe('proposal.docx')
    expect(docxEditor.componentInstance.documentBuffer).toBeInstanceOf(ArrayBuffer)

    const savedFile = new File(['saved'], 'proposal.docx')
    const editorError = new Error('editor failed')
    docxEditor.componentInstance.dirtyChange.emit(true)
    docxEditor.componentInstance.saveRequest.emit(savedFile)
    docxEditor.componentInstance.editorError.emit(editorError)

    expect(dirtyChanges).toEqual([true])
    expect(savedFiles).toEqual([savedFile])
    expect(errors).toEqual([editorError])
  })

  it('enables preview selection references for document previews with extracted text', () => {
    const fixture = TestBed.createComponent(FileViewerComponent)
    fixture.componentRef.setInput('filePath', 'proposal.docx')
    fixture.componentRef.setInput('referenceable', true)
    fixture.componentRef.setInput('file', {
      filePath: 'proposal.docx',
      fileType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      previewText: 'Executive summary\n\nNext steps'
    })
    fixture.detectChanges()

    expect(fixture.componentInstance.documentPreviewReferenceable()).toBe(true)
  })

  it('infers markdown preview line ranges from rendered heading text', () => {
    expect(inferMarkdownPreviewSelection('# Title\n\nParagraph text\n', 'Title')).toEqual({
      text: 'Title',
      startLine: 1,
      endLine: 1
    })
  })

  it('falls back to the first and last matching lines for multi-line preview selections', () => {
    expect(
      inferMarkdownPreviewSelection(
        '# Title\n\n- First item\n- Second item\n\nParagraph text\n',
        'First item\nSecond item'
      )
    ).toEqual({
      text: 'First item\nSecond item',
      startLine: 3,
      endLine: 4
    })
  })
})
