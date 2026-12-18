import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog'
import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import { EventStatus, EventSubscriptionService, EventTeam } from '../../@core/services/event-subscription.service'
import { SubscriptionDialog } from './subscription-dialog.component'

const draft: EventStatus = { state: 'draft', revision: 0 }
const enabled: EventStatus = { state: 'enabled', revision: 1, bindingId: 'binding', capture: true }
const target = {
  group: true,
  plugin: 'tasks',
  adapter: 'task',
  assistant: 'lead',
  sourceBindingRef: 'source',
  label: 'Task updates'
}
const team: EventTeam = {
  audience: 'a'.repeat(64),
  members: [
    { id: 'owner', name: 'Owner', lead: false, kind: 'user' },
    { id: 'lead', name: 'Lead', lead: true, kind: 'assistant' },
    { id: 'peer', name: 'Peer', lead: false, kind: 'assistant' }
  ]
}

async function setup(options: { status?: EventStatus; group?: boolean; extraTeam?: boolean } = {}) {
  const api = {
    status: jest.fn().mockResolvedValue(options.status ?? draft),
    teams: jest
      .fn()
      .mockResolvedValue([
        { id: 'first', title: 'One' },
        ...(options.extraTeam ? [{ id: 'second', title: 'Two' }] : [])
      ]),
    preview: jest.fn().mockResolvedValue(team),
    apply: jest.fn().mockResolvedValue({ confirmed: true, status: enabled })
  }
  const dialog = { close: jest.fn(), disableClose: false }
  const data = { target: { ...target, group: options.group ?? true }, isCurrent: jest.fn(() => true) }
  await TestBed.configureTestingModule({
    imports: [TranslateModule.forRoot(), SubscriptionDialog],
    providers: [
      { provide: EventSubscriptionService, useValue: api },
      { provide: DIALOG_DATA, useValue: data },
      { provide: DialogRef, useValue: dialog }
    ]
  }).compileComponents()
  const fixture = TestBed.createComponent(SubscriptionDialog)
  const component = fixture.componentInstance
  const root: HTMLElement = fixture.nativeElement
  const get = (selector: string) => {
    const node = root.querySelector<HTMLElement>(selector)
    if (!node) throw new Error('Missing control ' + selector)
    return node
  }
  const click = (selector: string) => {
    get(selector).click()
    fixture.detectChanges()
  }
  const grant = () => click('[data-testid="consent-grant"] input')
  const submit = () => click('[data-testid="consent-submit"]')
  const close = () => click('[data-testid="consent-close"]')
  const settle = async () => {
    fixture.detectChanges()
    // Let the status, teams, and membership promise chain drain before checking the rendered dialog.
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
    await fixture.whenStable()
    fixture.detectChanges()
  }
  await settle()
  return { api, dialog, data, component, fixture, get, click, close, submit, grant, settle }
}

describe('SubscriptionDialog', () => {
  it('reports cancellation without mutating an existing subscription', async () => {
    const { api, dialog, close } = await setup({ status: enabled })
    close()
    expect(dialog.close).toHaveBeenCalledWith(false)
    expect(api.apply).not.toHaveBeenCalled()
  })

  it('requires renewed consent for edits and snapshots only assistants other than the lead', async () => {
    const { component, grant, submit, api, click, settle, close, dialog } = await setup()
    expect(component.people).toBe('Owner')
    expect(component.recipients).toEqual(['peer'])
    submit()
    expect(api.apply).not.toHaveBeenCalled()
    grant()
    component.objective.setValue('  Verify failed jobs  ')
    expect(component.consent.value).toBe(false)
    grant()
    click('z-checkbox:not([data-testid]) input')
    expect(component.consent.value).toBe(false)
    expect(component.recipients).toEqual([])
    click('z-checkbox:not([data-testid]) input')
    grant()
    submit()
    await settle()
    expect(api.apply).toHaveBeenCalledWith(
      target,
      draft,
      { groupId: 'first', audience: team.audience, objective: 'Verify failed jobs', recipients: ['peer'] },
      expect.any(Function)
    )
    expect(component.done()).toBe(true)
    close()
    expect(dialog.close).toHaveBeenCalledWith(true)
  })

  it('does not admit double submission or early acknowledgment while saving', async () => {
    const { api, component, dialog, grant, submit, close, settle } = await setup({ group: false })
    let release!: () => void
    api.apply.mockReturnValueOnce(
      new Promise((resolve) => {
        release = () => resolve({ confirmed: true, status: enabled })
      })
    )
    grant()
    submit()
    submit()
    close()
    expect(dialog.disableClose).toBe(true)
    expect(dialog.close).not.toHaveBeenCalled()
    expect(api.apply).toHaveBeenCalledTimes(1)
    release()
    await settle()
    expect(component.done()).toBe(true)
    close()
    expect(dialog.close).toHaveBeenCalledWith(true)
  })

  it('allows a new explicit pause after an unconfirmed route without retrying the grant', async () => {
    const { api, component, dialog, grant, submit, settle, close, get } = await setup()
    api.apply.mockResolvedValueOnce({ confirmed: false, status: enabled })
    grant()
    submit()
    await settle()
    expect(component.warning()).toBe(true)
    expect(get('[role=alert]')).toBeTruthy()
    expect(component.consent.value).toBe(false)
    expect(component.done()).toBe(false)
    submit()
    expect(api.apply).toHaveBeenCalledTimes(1)
    api.apply.mockResolvedValueOnce({ confirmed: true, status: { ...enabled, state: 'paused', revision: 2 } })
    grant()
    submit()
    await settle()
    expect(api.apply).toHaveBeenLastCalledWith(target, enabled, undefined, expect.any(Function))
    expect(component.active).toBe(false)
    close()
    expect(dialog.close).toHaveBeenCalledWith(true)
  })

  it('cannot acknowledge an unknown result on close', async () => {
    const { api, component, dialog, grant, submit, settle, close } = await setup()
    api.apply.mockImplementationOnce(async () => {
      throw new Error('unreachable')
    })
    grant()
    submit()
    await settle()
    expect(component.current()).toBeNull()
    expect(component.warning()).toBe(true)
    expect(api.status).toHaveBeenCalledTimes(1)
    close()
    expect(dialog.close).toHaveBeenCalledWith(false)
  })

  it('discards stale membership replies even after selecting the same team again', async () => {
    const { component, api, settle } = await setup({ extraTeam: true })
    let release!: (value: EventTeam) => void
    api.preview.mockReturnValueOnce(
      new Promise((resolve) => {
        release = resolve
      })
    )
    component.group.setValue('first')
    component.group.setValue('second')
    component.group.setValue('first')
    await Promise.resolve()
    component.consent.setValue(true)
    release({ audience: 'obsolete', members: [] })
    await settle()
    expect(component.team()).toEqual(team)
    expect(component.recipients).toEqual(['peer'])
    component.group.setValue('')
    expect(component.consent.value).toBe(false)
    expect(component.team()).toBeNull()
  })

  it('blocks a stale dialog before a write if identity changes', async () => {
    const { grant, submit, api, data, dialog, close } = await setup()
    grant()
    data.isCurrent.mockReturnValue(false)
    submit()
    close()
    expect(api.apply).not.toHaveBeenCalled()
    expect(dialog.close).toHaveBeenCalledWith(false)
  })
})
