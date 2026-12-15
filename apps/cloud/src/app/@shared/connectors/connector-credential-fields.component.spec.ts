import { TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { TranslateModule, TranslateService } from '@ngx-translate/core'
import type { ConnectorAuthMethodDefinition } from '@xpert-ai/plugin-sdk/connector'
import { ConnectorCredentialFieldsComponent } from './connector-credential-fields.component'
import {
  configureConnectorCredentialControls,
  connectorAccountSummary,
  connectorAuthMethods,
  connectorStatusLabel,
  createConnectorCredentialForm,
  extractConnectorCredentialValues,
  normalizeConnectorSelection
} from './connector-credential-form.util'

const key: ConnectorAuthMethodDefinition = {
  id: 'key',
  type: 'api_key',
  label: 'Key',
  credentials: {
    fields: [
      { name: 'port', label: 'Port', required: true },
      { name: 'token', label: 'Token', type: 'password', placeholder: 'Enter token', required: true }
    ],
    defaultValues: { port: 0, token: 'masked' }
  }
}
const oauth: ConnectorAuthMethodDefinition = {
  id: 'oauth',
  type: 'oauth2',
  label: 'OAuth',
  appCredentials: {
    fields: [{ name: 'clientSecret', label: 'Client secret', secret: true, required: true }],
    defaultValues: { clientSecret: 'masked' }
  }
}

describe('Connector credential forms', () => {
  it('keeps legacy OAuth, filters retired methods and normalizes a single selection', () => {
    const provider = { provider: 'example', label: 'Example' }
    expect(connectorAuthMethods({ ...provider, auth: { type: 'oauth2' } })[0].id).toBe('oauth2')
    expect(connectorAuthMethods({ ...provider, authMethods: [key, { ...oauth, deprecated: true }] })).toEqual([key])
    expect(normalizeConnectorSelection([0, 'other'])).toBe('0')
    expect(normalizeConnectorSelection([])).toBe('')
  })

  it('only relaxes required secrets on a reusable API key binding and drops obsolete controls', () => {
    const form = createConnectorCredentialForm(key, false)
    expect(form.controls.token.hasError('required')).toBe(true)
    configureConnectorCredentialControls(form, key, true)
    expect(form.valid).toBe(true)
    expect(extractConnectorCredentialValues(form, key)).toEqual({ values: { port: '0' } })
    form.controls.port.setValue('')
    expect(form.invalid).toBe(true)
    configureConnectorCredentialControls(form, oauth, true)
    expect(form.controls.token).toBeUndefined()
    expect(form.controls.clientSecret.value).toBe('')
    expect(form.controls.clientSecret.hasError('required')).toBe(true)
    expect(extractConnectorCredentialValues(form, oauth)).toEqual({})
  })

  it('uses the first nonblank public account identifier and keeps the unconfigured label', () => {
    const profile = { email: ' first ', name: 'second', userId: 'third', openId: 'fourth' }
    expect(connectorAccountSummary(profile)).toBe('first')
    expect(connectorAccountSummary({ ...profile, email: ' ' })).toBe('second')
    expect(connectorAccountSummary({ userId: 'third', openId: 'fourth' })).toBe('third')
    expect(connectorAccountSummary({ openId: 'fourth' })).toBe('fourth')
    expect(connectorAccountSummary({ userId: 1 })).toBeNull()
    expect(connectorStatusLabel('not_configured')).toBe('XP.Explore.Application.Connectors.NotConfigured')
  })
})

describe('ConnectorCredentialFieldsComponent', () => {
  afterEach(() => TestBed.resetTestingModule())

  it('binds the parent form and only offers the keep-secret hint when explicitly enabled', async () => {
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), ConnectorCredentialFieldsComponent]
    }).compileComponents()
    const translate = TestBed.inject(TranslateService)
    translate.setTranslation('en', {
      XP: { Explore: { Application: { Connectors: { LeaveBlankToKeepSecret: 'Keep secret' } } } }
    })
    translate.use('en')
    const fixture = TestBed.createComponent(ConnectorCredentialFieldsComponent)
    const form = createConnectorCredentialForm(key, true)
    fixture.componentRef.setInput('form', form)
    fixture.componentRef.setInput('method', key)
    fixture.componentRef.setInput('authMethods', [key])
    fixture.componentRef.setInput('preserveSecrets', true)
    fixture.detectChanges()
    const host: HTMLElement = fixture.nativeElement
    const [port, token] = Array.from(host.querySelectorAll('input'))
    expect(host.querySelector('z-select')).toBeNull()
    expect([port.type, port.autocomplete, port.value]).toEqual(['text', 'off', '0'])
    expect([token.type, token.autocomplete, token.value, token.placeholder]).toEqual([
      'password',
      'new-password',
      '',
      'Keep secret'
    ])
    token.value = 'replacement'
    token.dispatchEvent(new Event('input'))
    expect(form.controls.token.value).toBe('replacement')

    fixture.componentRef.setInput('preserveSecrets', false)
    fixture.componentRef.setInput('authMethods', [key, oauth])
    fixture.detectChanges()
    expect(token.placeholder).toBe('Enter token')
    const changed = jest.fn()
    fixture.componentInstance.methodChange.subscribe(changed)
    fixture.debugElement.query(By.css('z-select')).triggerEventHandler('zSelectionChange', 'oauth')
    expect(changed).toHaveBeenCalledWith('oauth')
  })
})
