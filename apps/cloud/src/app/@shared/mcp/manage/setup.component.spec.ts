import { DialogRef } from '@angular/cdk/dialog'
import { HttpErrorResponse } from '@angular/common/http'
import { TestBed } from '@angular/core/testing'
import { McpConsumerOAuthClientService, MCPServerType, TMCPServer, XpertToolsetService } from '@cloud/app/@core'
import { of, throwError } from 'rxjs'
import { McpSetupComponent } from './setup.component'

jest.mock('@cloud/app/@core', () => ({
  MCPServerType: jest.requireActual('@xpert-ai/contracts').MCPServerType,
  XpertToolsetCategoryEnum: jest.requireActual('@xpert-ai/contracts').XpertToolsetCategoryEnum,
  McpConsumerOAuthClientService: class {},
  XpertToolsetService: class {}
}))
jest.mock('../server/server.component', () => ({ MCPServerFormComponent: class {} }))
jest.mock('@xpert-ai/headless-ui', () => ({ XpDialogFrameImports: [] }))

describe('McpSetupComponent', () => {
  const server = { type: MCPServerType.HTTP, url: 'https://reports.example.test/mcp' }
  const auth = { type: 'oauth' as const, binding: 'user' as const }
  const draftId = 'draft'
  const capabilities = {
    tools: [{ name: 'read' }, { name: 'edit' }],
    resources: [],
    resourceTemplates: [],
    prompts: [],
    apps: []
  }

  async function setup(config: TMCPServer = server) {
    const api = {
      getAllByWorkspace: jest.fn(() => of({ items: [] })),
      previewMcp: jest.fn().mockReturnValue(of({ server: capabilities, tools: capabilities.tools })),
      commitMcp: jest.fn().mockReturnValue(of({ id: draftId })),
      create: jest.fn().mockReturnValue(of({ id: 'created' }))
    }
    const oauth = {
      beginDraft: jest.fn().mockReturnValue(of({ toolsetId: draftId, status: 'connected' })),
      discard: jest.fn().mockReturnValue(of({}))
    }
    const dialog = { close: jest.fn() }
    await TestBed.configureTestingModule({
      providers: [
        { provide: DialogRef, useValue: dialog },
        { provide: XpertToolsetService, useValue: api },
        { provide: McpConsumerOAuthClientService, useValue: oauth }
      ]
    })
      .overrideComponent(McpSetupComponent, { set: { imports: [], template: '' } })
      .compileComponents()
    const fixture = TestBed.createComponent(McpSetupComponent)
    fixture.componentRef.setInput('workspaceId', 'workspace')
    fixture.componentRef.setInput('config', config)
    fixture.detectChanges()
    return { fixture, wizard: fixture.componentInstance, api, oauth, dialog }
  }

  it('returns an explicit cancellation result without selecting an unsaved service in Studio', async () => {
    const { wizard, dialog } = await setup()
    wizard.close()
    expect(dialog.close).toHaveBeenCalledWith({ saved: false })
  })

  it('blocks credential-bearing addresses before preview, sign-in or switching to advanced settings', async () => {
    const { wizard, api, oauth } = await setup({ ...server, auth })
    const advanced = jest.fn()
    wizard.advanced.subscribe(advanced)
    wizard.setUrl(server.url + '?region=us&api%5Fkey=example')
    expect(wizard.valid()).toBe(false)
    wizard.useAdvanced()
    await wizard.next()
    expect(wizard.step()).toBe(1)
    expect(advanced).not.toHaveBeenCalled()
    expect(oauth.beginDraft).not.toHaveBeenCalled()
    expect(api.previewMcp).not.toHaveBeenCalled()
    wizard.setUrl(server.url + '?region=us')
    expect(wizard.valid()).toBe(true)
  })

  it('accepts ordinary query parameters and saves only selected tools', async () => {
    const { wizard, api, dialog } = await setup()
    const url = server.url + '?region=us&limit=20'
    wizard.setUrl(url)
    await wizard.next()
    expect(wizard.valid()).toBe(false)
    wizard.toggle('read', true)
    await wizard.next()
    const saved = api.create.mock.calls[0][0]
    expect(JSON.parse(saved.schema).mcpServers[''].url).toBe(url)
    expect(saved.tools).toEqual([
      { name: 'read', disabled: false },
      { name: 'edit', disabled: true }
    ])
    expect(dialog.close).toHaveBeenCalledWith({ saved: true, toolset: expect.objectContaining({ id: 'created' }) })
  })

  it('allows a service with resources and no tools', async () => {
    const { wizard, api } = await setup()
    api.previewMcp.mockReturnValueOnce(
      of({ server: { ...capabilities, tools: [], resources: [{ name: 'reports' }] }, tools: [] })
    )
    await wizard.next()
    await wizard.next()
    expect(api.create).toHaveBeenCalledWith(expect.objectContaining({ tools: [] }))
  })

  it('omits prefilled headers from OAuth preview, commit and result without mutating the input', async () => {
    const config = { ...server, auth, headers: { Accept: 'application/json' } }
    const { wizard, api, dialog, fixture, oauth } = await setup(config)
    await wizard.next()
    await wizard.next()
    wizard.toggle('read', true)
    await wizard.next()
    const expected = { ...server, auth }
    for (const call of [api.previewMcp, api.commitMcp]) {
      expect(call).toHaveBeenCalledWith('workspace', expect.objectContaining({ server: expected, draftId }))
    }
    expect(JSON.parse(dialog.close.mock.calls[0][0].toolset.schema).mcpServers['']).toEqual(expected)
    expect(config.headers.Accept).toBe('application/json')
    fixture.destroy()
    expect(oauth.discard).not.toHaveBeenCalled()
  })

  it('preserves headers for manual authentication', async () => {
    const headers = { 'X-Project': '{{env.PROJECT}}' }
    const { wizard, api } = await setup({ ...server, auth: { type: 'manual_header' }, headers })
    await wizard.next()
    await wizard.next()
    expect(api.previewMcp.mock.calls[0][1].server.headers).toEqual(headers)
  })

  it('prevents members from starting organization authorization', async () => {
    const { wizard, oauth } = await setup({ ...server, auth: { ...auth, binding: 'organization' } })
    await wizard.next()
    expect(wizard.valid()).toBe(false)
    await wizard.next()
    expect(oauth.beginDraft).not.toHaveBeenCalled()
  })

  it('discards pending sign-in once when returning after an authentication challenge', async () => {
    const { wizard, api, oauth, fixture } = await setup()
    api.previewMcp.mockReturnValueOnce(throwError(() => new HttpErrorResponse({ status: 422 })))
    oauth.beginDraft.mockReturnValue(
      of({ toolsetId: draftId, status: 'pending', authorizationUrl: 'https://login.example.test/auth' })
    )
    await wizard.next()
    expect(wizard.server().auth).toEqual(auth)
    await wizard.next()
    wizard.back()
    expect(wizard.link()).toBe('')
    expect(wizard.step()).toBe(2)
    fixture.destroy()
    expect(oauth.discard).toHaveBeenCalledTimes(1)
    expect(oauth.discard).toHaveBeenCalledWith('workspace', draftId)
  })
})
