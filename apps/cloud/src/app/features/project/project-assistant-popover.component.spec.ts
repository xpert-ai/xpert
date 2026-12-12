import { Component, input } from '@angular/core'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { of, Subject, throwError } from 'rxjs'
import { XpertProjectApiService } from './project-api.service'
import { XpertProjectAssistantChatComponent } from './project-assistant-chat.component'
import { XpertProjectAssistantPopoverComponent } from './project-assistant-popover.component'

@Component({
  standalone: true,
  selector: 'xp-project-assistant-chat',
  template: '<textarea></textarea>'
})
class ProjectChatStub {
  readonly projectId = input.required<string>()
  readonly projectName = input.required<string>()
  readonly assistantId = input.required<string>()
  readonly name = input.required<string>()
}

describe('Project main assistant', () => {
  const bot = (id: string) => ({ id, assistantId: id, name: 'Reviewer' })
  function setup(assistantId: string | null = 'reviewer', canManage = true, canUse = true) {
    const api = {
      defaultAssistant: jest.fn().mockReturnValue(of({ assistantId })),
      boundExperts: jest.fn().mockReturnValue(of({ items: [bot('reviewer'), bot('writer')], total: 2 })),
      projectExpert: jest.fn((_project: string, id: string) => of(bot(id))),
      setDefaultAssistant: jest.fn().mockReturnValue(of({ assistantId: 'writer' }))
    }
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), XpertProjectAssistantPopoverComponent],
      providers: [{ provide: XpertProjectApiService, useValue: api }]
    }).overrideComponent(XpertProjectAssistantPopoverComponent, {
      remove: { imports: [XpertProjectAssistantChatComponent] },
      add: { imports: [ProjectChatStub] }
    })
    const fixture = TestBed.createComponent(XpertProjectAssistantPopoverComponent)
    const component = fixture.componentInstance
    const root: HTMLElement = fixture.nativeElement
    const permission = (canManage: boolean, canUse: boolean) =>
      fixture.componentRef.setInput('access', { capabilities: { canRead: true, canManage, canUse } })
    fixture.componentRef.setInput('project', { id: 'project', name: 'Example' })
    permission(canManage, canUse)
    fixture.detectChanges()
    const settle = async () => {
      fixture.detectChanges()
      // Resolving the main assistant starts a second request for the expert or list.
      await fixture.whenStable()
      fixture.detectChanges()
      await fixture.whenStable()
      fixture.detectChanges()
    }
    const toggle = (newState: 'open' | 'closed') => {
      root.querySelector('[popover]')!.dispatchEvent(Object.assign(new Event('beforetoggle'), { newState }))
      return settle()
    }
    return { fixture, component, root, api, settle, toggle, permission }
  }

  afterEach(() => TestBed.resetTestingModule())

  it('lazily mounts one authorized chat and keeps its draft when hiding or choosing an assistant', async () => {
    const { fixture, component, root, api, settle, toggle } = setup()
    expect(api.defaultAssistant).not.toHaveBeenCalled()
    await toggle('open')
    expect(api.defaultAssistant).toHaveBeenCalledWith('project')
    expect(api.projectExpert).toHaveBeenCalledWith('project', 'reviewer')
    expect(api.boundExperts).not.toHaveBeenCalled()
    const draft = root.querySelector('textarea')!
    draft.value = 'Not sent'
    await toggle('closed')
    expect(component.visible()).toBe(false)
    await toggle('open')
    component.toggleChooser()
    await settle()
    expect(api.boundExperts).toHaveBeenCalledWith('project')
    expect(draft.closest('[inert]')).not.toBeNull()
    fixture.componentRef.setInput('project', { id: 'project', name: 'Renamed' })
    component.toggleChooser()
    await settle()
    expect(draft.closest('[inert]')).toBeNull()
    expect(root.querySelector('textarea')).toBe(draft)
    expect(draft.value).toBe('Not sent')
    expect(api.defaultAssistant).toHaveBeenCalledTimes(1)
    expect(api.projectExpert).toHaveBeenCalledTimes(1)
    expect(api.setDefaultAssistant).not.toHaveBeenCalled()
  })

  it('prevents a viewer from setting a default or opening an unauthorized chat', async () => {
    const { component, root, api, toggle, permission, settle } = setup('reviewer', false, false)
    await toggle('open')
    expect(root.textContent).toContain('ChatUnavailable')
    expect(api.projectExpert).not.toHaveBeenCalled()
    permission(false, true)
    await settle()
    expect(component.currentBot()?.id).toBe('reviewer')
    component.toggleChooser()
    expect(component.selecting()).toBe(false)
    permission(false, false)
    await settle()
    expect(root.querySelector('textarea')).toBeNull()
    expect(api.setDefaultAssistant).not.toHaveBeenCalled()
  })

  it('does not assign a default when a non-manager opens an unconfigured project', async () => {
    const { component, root, api, toggle } = setup(null, false, true)
    await toggle('open')
    expect(root.textContent).toContain('AskManager')
    expect(component.selecting()).toBe(true)
    await component.choose('writer')
    expect(api.setDefaultAssistant).not.toHaveBeenCalled()
    expect(api.projectExpert).not.toHaveBeenCalled()
  })

  it('saves only a bound expert once and waits for the server before using it', async () => {
    const { component, api, toggle, settle } = setup(null)
    const saved = new Subject<{ assistantId: string }>()
    api.setDefaultAssistant.mockReturnValue(saved)
    await toggle('open')
    await component.choose('outsider')
    expect(api.setDefaultAssistant).not.toHaveBeenCalled()
    const pending = component.choose('writer')
    await component.choose('reviewer')
    expect(api.setDefaultAssistant).toHaveBeenCalledTimes(1)
    expect(api.setDefaultAssistant).toHaveBeenCalledWith('project', 'writer')
    expect(api.projectExpert).not.toHaveBeenCalled()
    saved.next({ assistantId: 'writer' })
    await pending
    await settle()
    expect(component.currentBot()?.id).toBe('writer')
    expect(component.selecting()).toBe(false)
  })

  it('keeps the original chat available when the server denies a change', async () => {
    const { component, api, toggle, settle, root } = setup()
    await toggle('open')
    const initial = root.querySelector('textarea')
    component.toggleChooser()
    await settle()
    api.setDefaultAssistant.mockReturnValue(throwError(() => new Error('Denied')))
    await component.choose('writer')
    await settle()
    expect(root.querySelector('[role=alert]')?.textContent).toContain('Denied')
    component.toggleChooser()
    await settle()
    expect(root.querySelector('textarea')).toBe(initial)
    expect(component.currentBot()?.id).toBe('reviewer')
    expect(component.error()).toBe('')
  })

  it('rejects an unrelated expert, retains the error across the chooser and supports retry', async () => {
    const { component, api, toggle, settle, root } = setup()
    api.projectExpert.mockReturnValueOnce(of(bot('wrong')))
    await toggle('open')
    expect(root.querySelector('textarea')).toBeNull()
    component.toggleChooser()
    await settle()
    component.toggleChooser()
    await settle()
    expect(component.error()).toContain('Unavailable')
    component.retry()
    await settle()
    expect(component.currentBot()?.id).toBe('reviewer')
  })

  it('can reload the project binding after a failed first open', async () => {
    const { component, api, toggle, settle } = setup()
    api.defaultAssistant.mockReturnValueOnce(throwError(() => new Error('Not available')))
    await toggle('open')
    expect(component.error()).toBe('Not available')
    expect(api.projectExpert).not.toHaveBeenCalled()
    component.retry()
    await settle()
    expect(component.currentBot()?.id).toBe('reviewer')
  })

  it('drops the current chat when navigating to another project', async () => {
    const { fixture, component, api, toggle, settle, root } = setup()
    await toggle('open')
    await toggle('closed')
    fixture.componentRef.setInput('project', { id: 'other', name: 'Other' })
    await settle()
    expect(root.querySelector('textarea')).toBeNull()
    expect(component.currentBot()).toBeNull()
    await toggle('open')
    expect(api.defaultAssistant).toHaveBeenLastCalledWith('other')
    expect(api.projectExpert).toHaveBeenLastCalledWith('other', 'reviewer')
  })
})
