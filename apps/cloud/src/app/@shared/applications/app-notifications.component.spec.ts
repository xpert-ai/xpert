import { TestBed } from '@angular/core/testing'
import { TranslateModule } from '@ngx-translate/core'
import type { ApplicationNotificationForm } from '@xpert-ai/contracts'
import { PluginApplicationService } from '@cloud/app/@core'
import { of, Subject, throwError } from 'rxjs'
import { AppNotificationsComponent } from './app-notifications.component'

jest.mock('@cloud/app/@core', () => ({
  PluginApplicationService: class {},
  getErrorMessage: (error: Error) => error.message
}))

describe('application notification form', () => {
  const app = { pluginName: '@acme/example', appName: 'example' }
  const api = { notificationSettings: jest.fn(), saveNotificationSettings: jest.fn() }
  let catalog: ApplicationNotificationForm

  beforeEach(() => {
    catalog = {
      settings: {
        schemaVersion: 2,
        revision: 3,
        channels: {
          'fixture.push': { enabled: true, configVersion: 1, config: { connection: 'bot-a', mode: 'link' } },
          'fixture.mail': { enabled: false, configVersion: 1, config: { service: '' } }
        }
      },
      channels: [
        {
          channel: 'fixture.push',
          available: true,
          configVersion: 1,
          label: { en_US: 'Push', zh_Hans: '推送' },
          defaults: { connection: 'bot-a', mode: 'link' },
          fields: [
            {
              key: 'connection',
              label: { en_US: 'Connection', zh_Hans: '连接' },
              options: ['bot-a', 'bot-b'].map((value) => ({ value, label: { en_US: value, zh_Hans: value } }))
            },
            {
              key: 'mode',
              label: { en_US: 'Mode', zh_Hans: '方式' },
              options: ['link', 'decision'].map((value) => ({ value, label: { en_US: value, zh_Hans: value } }))
            }
          ]
        },
        {
          channel: 'fixture.mail',
          available: true,
          configVersion: 1,
          label: { en_US: 'Mail', zh_Hans: '邮件' },
          defaults: { service: '' },
          fields: [
            {
              key: 'service',
              label: { en_US: 'Service', zh_Hans: '服务' },
              options: ['', 'smtp-a'].map((value) => ({
                value,
                label: { en_US: value || 'Default', zh_Hans: value || '默认' }
              }))
            }
          ]
        }
      ]
    }
    api.notificationSettings.mockReset().mockImplementation(() => of(catalog))
    api.saveNotificationSettings.mockReset()
    TestBed.configureTestingModule({
      imports: [AppNotificationsComponent, TranslateModule.forRoot()],
      providers: [{ provide: PluginApplicationService, useValue: api }]
    })
  })

  afterEach(() => TestBed.resetTestingModule())

  async function render() {
    const fixture = TestBed.createComponent(AppNotificationsComponent)
    fixture.componentRef.setInput('app', app)
    fixture.componentRef.setInput('channels', ['fixture.push', 'fixture.mail'])
    fixture.componentRef.setInput('installed', true)
    fixture.detectChanges()
    await fixture.whenStable()
    fixture.detectChanges()
    const component = fixture.componentInstance
    const host: HTMLElement = fixture.nativeElement
    const button = () => host.querySelector<HTMLButtonElement>('button[z-button]')!
    const change = (key: string, value: string) => {
      const section = component.sections().find((section) => section.fields.some((f) => f.key === key))!
      component.update(section, key, value)
      fixture.detectChanges()
    }
    return { fixture, component, host, button, change }
  }

  it('renders declared channel definitions and disables saving until a selection changes', async () => {
    const { fixture, component, host, button } = await render()
    expect(host.textContent).toContain('bot-a')
    expect(host.querySelectorAll('z-select')).toHaveLength(4)
    expect(button().disabled).toBe(true)
    await component.save()
    expect(api.saveNotificationSettings).not.toHaveBeenCalled()
    fixture.componentRef.setInput('channels', ['fixture.mail'])
    fixture.detectChanges()
    expect(host.querySelectorAll('z-select')).toHaveLength(1)
    expect(component.dirty()).toBe(false)
  })

  it.each([
    ['connection', 'bot-b', 'bot-a'],
    ['mode', 'decision', 'link'],
    ['service', 'smtp-a', '']
  ])('becomes pristine when %s is restored', async (field, next, original) => {
    const { button, change } = await render()
    change(field, next)
    expect(button().disabled).toBe(false)
    change(field, original)
    expect(button().disabled).toBe(true)
  })

  it('treats omitted channels and explicitly disabled channels as the same editable state', async () => {
    catalog.settings = { schemaVersion: 2, revision: 0, channels: {} }
    const { component, button, fixture } = await render()
    component.enable(component.sections()[0], 'on')
    component.enable(component.sections()[0], 'off')
    fixture.detectChanges()
    expect(component.dirty()).toBe(false)
    expect(button().disabled).toBe(true)
  })

  it('keeps unrelated channel settings and revision when editing, then adopts the saved baseline', async () => {
    const { fixture, component, change, button } = await render()
    change('service', 'smtp-a')
    expect(component.value()?.channels['fixture.push']).toEqual(catalog.settings.channels['fixture.push'])
    expect(component.value()?.revision).toBe(3)
    const saved = { ...catalog, settings: { ...component.value()!, revision: 4 } }
    api.saveNotificationSettings.mockReturnValue(of(saved))
    button().click()
    await fixture.whenStable()
    fixture.detectChanges()
    expect(api.saveNotificationSettings).toHaveBeenCalledWith(app, expect.objectContaining({ revision: 3 }))
    expect(component.value()?.revision).toBe(4)
    expect(button().disabled).toBe(true)
    change('service', '')
    expect(button().disabled).toBe(false)
    change('service', 'smtp-a')
    expect(button().disabled).toBe(true)
  })

  it('preserves changes after a failed save and prevents writes while busy or externally disabled', async () => {
    const { fixture, component, change, button } = await render()
    change('mode', 'decision')
    api.saveNotificationSettings.mockReturnValueOnce(throwError(() => new Error('Save failed')))
    await component.save()
    fixture.detectChanges()
    expect(component.error()).toBe('Save failed')
    expect(button().disabled).toBe(false)
    const pending = new Subject<ApplicationNotificationForm>()
    api.saveNotificationSettings.mockReturnValue(pending)
    const saving = component.save()
    fixture.detectChanges()
    expect(button().disabled).toBe(true)
    await component.save()
    expect(api.saveNotificationSettings).toHaveBeenCalledTimes(2)
    pending.error(new Error('Still unavailable'))
    await saving
    fixture.componentRef.setInput('disabled', true)
    fixture.detectChanges()
    expect(button().disabled).toBe(true)
    await component.save()
    expect(api.saveNotificationSettings).toHaveBeenCalledTimes(2)
  })

  it('ignores option-label changes and rejects selections absent from a channel definition', async () => {
    const { component, change, button, fixture } = await render()
    change('connection', 'not-an-option')
    expect(component.value()).toEqual(catalog.settings)
    component.form.set({
      ...catalog,
      channels: catalog.channels.map((c) => ({ ...c, label: { en_US: 'Renamed', zh_Hans: '改名' } }))
    })
    fixture.detectChanges()
    expect(button().disabled).toBe(true)
  })
})
