import { TestBed } from '@angular/core/testing'
import { provideHttpClient } from '@angular/common/http'
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing'
import { TranslateModule } from '@ngx-translate/core'
import { OutputPreferencesComponent } from './output-preferences.component'
jest.mock('../../@core/state/constants', () => ({ API_PREFIX: '/api' }))

it('renders and saves a newly discovered channel without a platform-specific picker', async () => {
  TestBed.configureTestingModule({
    imports: [OutputPreferencesComponent, TranslateModule.forRoot()],
    providers: [provideHttpClient(), provideHttpClientTesting()]
  })
  const fixture = TestBed.createComponent(OutputPreferencesComponent)
  const component = fixture.componentInstance
  const http = TestBed.inject(HttpTestingController)
  try {
    const opening = component.toggle()
    http.expectOne('/api/user-notifications/preferences').flush({
      preferences: [],
      kinds: [{ key: 'fixture.output', label: { en_US: 'Result', zh_Hans: '结果' } }],
      channels: [
        {
          channel: 'acme.push',
          available: true,
          configVersion: 1,
          label: { en_US: 'Push', zh_Hans: '推送' },
          defaults: { route: 'a' },
          fields: [
            {
              key: 'route',
              label: { en_US: 'Destination', zh_Hans: '目的地' },
              options: [
                { value: 'a', label: { en_US: 'A', zh_Hans: 'A' } },
                { value: 'b', label: { en_US: 'B', zh_Hans: 'B' } }
              ]
            }
          ]
        }
      ]
    })
    await opening
    fixture.detectChanges()
    component.select('fixture.output', 'acme.push')
    fixture.detectChanges()
    expect(fixture.nativeElement.textContent).toContain('Destination')
    component.configure('route', 'b')
    const saving = component.save(true)
    const request = http.expectOne('/api/user-notifications/preferences')
    expect(request.request.body).toEqual({
      kind: 'fixture.output',
      channel: 'acme.push',
      enabled: true,
      quiet: null,
      delivery: { enabled: true, configVersion: 1, config: { route: 'b' } }
    })
    request.flush({ saved: true })
    await saving
    expect(component.saveFailed()).toBe(false)
    http.verify()
  } finally {
    TestBed.resetTestingModule()
  }
})

describe('delivery preference controls', () => {
  const url = '/api/user-notifications/preferences'
  const channel = {
    channel: 'email',
    available: true,
    label: { en_US: 'Email', zh_Hans: '邮件' },
    configVersion: 2,
    defaults: { smtp: 'default' },
    fields: [
      {
        key: 'smtp',
        label: { en_US: 'Mail service' },
        options: [
          { value: 'default', label: { en_US: 'Default' } },
          { value: 'other', label: { en_US: 'Other' } }
        ]
      }
    ]
  }
  const kind = { key: 'reminder', label: { en_US: 'Reminders' }, channels: ['email'] }
  const form = { preferences: [], kinds: [kind], channels: [channel] }

  function setup() {
    TestBed.configureTestingModule({
      imports: [OutputPreferencesComponent, TranslateModule.forRoot()],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    })
    const fixture = TestBed.createComponent(OutputPreferencesComponent)
    const http = TestBed.inject(HttpTestingController)
    const root: HTMLElement = fixture.nativeElement
    return { fixture, root, http, component: fixture.componentInstance }
  }
  afterEach(() => {
    TestBed.inject(HttpTestingController).verify()
    TestBed.resetTestingModule()
  })

  it('retains configuration and quiet hours on a failed save, prevents duplicate requests and supports cancel', async () => {
    const { fixture, root, http, component } = setup()
    const opening = component.toggle()
    http.expectOne(url).flush(form)
    await opening
    component.select(kind.key, channel.channel)
    component.configure('smtp', 'other')
    component.zone.setValue('UTC')
    component.start.setValue('22:00')
    component.end.setValue('07:00')
    const saving = component.save(true)
    fixture.detectChanges()
    const request = http.expectOne(url)
    expect(request.request.body).toEqual({
      kind: kind.key,
      channel: channel.channel,
      enabled: true,
      quiet: { zone: 'UTC', start: '22:00', end: '07:00' },
      delivery: { enabled: true, configVersion: 2, config: { smtp: 'other' } }
    })
    expect(root.querySelector('fieldset')?.disabled).toBe(true)
    expect(root.querySelector('button')?.disabled).toBe(true)
    await component.save(true)
    http.expectNone(url)
    request.flush({}, { status: 400, statusText: 'Invalid' })
    await saving
    fixture.detectChanges()
    expect(root.querySelector('z-alert')).toBeTruthy()
    expect(component.configuration()).toEqual({ smtp: 'other' })
    expect(component.start.value).toBe('22:00')
    root.querySelector<HTMLButtonElement>('fieldset button[zType="ghost"]')?.click()
    fixture.detectChanges()
    expect(root.querySelector('fieldset')).toBeNull()
    expect(component.saveFailed()).toBe(false)
    expect(component.enabled(kind.key, channel.channel)).toBe(false)
  })

  it('keeps a failed save visible when collapsed and retains the draft across a successful reload', async () => {
    const { fixture, root, http, component } = setup()
    const opening = component.toggle()
    http.expectOne(url).flush(form)
    await opening
    component.select(kind.key, channel.channel)
    component.configure('smtp', 'other')
    component.zone.setValue('UTC')
    component.start.setValue('20:00')
    component.end.setValue('05:00')
    const saving = component.save(true)
    await component.toggle()
    http.expectOne({ method: 'PUT', url }).flush({}, { status: 503, statusText: 'Unavailable' })
    await saving
    fixture.detectChanges()
    expect(root.querySelector('section')).toBeNull()
    expect(root.querySelector('z-alert')?.textContent).toContain('XP.Notifications.PreferenceSaveError')
    const reopening = component.toggle()
    http.expectOne({ method: 'GET', url }).flush(form)
    await reopening
    fixture.detectChanges()
    expect(component.loadFailed()).toBe(false)
    expect(root.querySelector('z-alert')?.textContent).toContain('XP.Notifications.PreferenceSaveError')
    expect(component.selected()?.channel).toBe(channel.channel)
    expect(component.configuration()).toEqual({ smtp: 'other' })
    expect(component.start.value).toBe('20:00')
    expect(component.end.value).toBe('05:00')
    expect(component.zone.value).toBe('UTC')
    const retry = component.save(true)
    http.expectOne({ method: 'PUT', url }).flush({})
    await retry
    fixture.detectChanges()
    expect(root.querySelector('z-alert')).toBeNull()
    expect(component.selected()).toBeNull()
  })

  it('keeps application-managed delivery locked while saving recipient quiet hours', async () => {
    const { fixture, root, http, component } = setup()
    const opening = component.toggle()
    http.expectOne(url).flush({ ...form, kinds: [{ ...kind, applicationManaged: true }] })
    await opening
    component.select(kind.key, channel.channel)
    fixture.detectChanges()
    expect(root.querySelector('z-select')).toBeNull()
    expect(root.querySelectorAll('input[type=time]')).toHaveLength(2)
    expect(component.enabled(kind.key, channel.channel)).toBe(true)
    component.zone.setValue('UTC')
    component.start.setValue('22:00')
    component.end.setValue('07:00')
    const saving = component.save(true)
    const request = http.expectOne(url)
    expect(request.request.body.delivery).toBeNull()
    expect(request.request.body.quiet).toEqual({ zone: 'UTC', start: '22:00', end: '07:00' })
    request.flush({})
    await saving
    expect(component.selected()).toBeNull()
  })

  it('retries a failed load, disables unavailable configuration and still allows turning the channel off', async () => {
    const { fixture, root, http, component } = setup()
    const opening = component.toggle()
    http.expectOne(url).flush({}, { status: 503, statusText: 'Unavailable' })
    await opening
    fixture.detectChanges()
    expect(root.querySelector('z-alert')).toBeTruthy()
    const retry = component.load()
    http.expectOne(url).flush({ ...form, channels: [{ ...channel, available: false }] })
    await retry
    component.select(kind.key, channel.channel)
    fixture.detectChanges()
    expect(root.querySelector<HTMLButtonElement>('z-select button')?.disabled).toBe(true)
    expect(root.querySelector<HTMLButtonElement>('fieldset div[xpDialogActionGroup] button:last-child')?.disabled).toBe(
      true
    )
    const saving = component.save(false)
    const request = http.expectOne(url)
    expect(request.request.body.enabled).toBe(false)
    request.flush({})
    await saving
  })
})
