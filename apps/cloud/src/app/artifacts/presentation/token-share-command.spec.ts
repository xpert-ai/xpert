import { of } from 'rxjs'
import { ARTIFACT_TOKEN_SHARE_MANAGE_COMMAND } from '@xpert-ai/contracts'
import {
  ViewClientCommandRegistry,
  type ViewClientCommandContext
} from '../../@shared/view-extension/view-client-command-registry.service'
import { registerArtifactTokenShareCommand } from './token-share-command'

describe('Token sharing management host boundary', () => {
  const command = ARTIFACT_TOKEN_SHARE_MANAGE_COMMAND
  const id = '00000000-0000-4000-8000-000000000001'
  const context: ViewClientCommandContext = {
    hostType: 'agent',
    hostId: id,
    viewKey: 'dashboard',
    runtimeScope: { projectId: id },
    manifest: { key: 'dashboard', title: 'Dashboard', clientCommands: [{ key: command }] }
  }
  const request = {
    action: 'create',
    artifactId: id,
    versionId: id,
    expiresAt: null,
    expectedLinkId: null,
    confirmed: true
  }
  const registry = new ViewClientCommandRegistry()
  const http = { get: jest.fn(() => of({})), post: jest.fn(() => of({ url: 'one-time-url' })) }
  beforeAll(() => registerArtifactTokenShareCommand(registry, http))
  beforeEach(() => jest.clearAllMocks())

  it('requires a declared command in a normal project host', async () => {
    for (const denied of [
      { ...context, hostType: 'embedded' },
      { ...context, runtimeScope: undefined },
      { ...context, runtimeScope: { projectId: id, groupId: id } },
      { ...context, manifest: { ...context.manifest, clientCommands: [] } }
    ]) {
      await expect(registry.execute(command, request, denied)).resolves.toMatchObject({
        success: false,
        code: 'forbidden'
      })
    }
    expect(http.post).not.toHaveBeenCalled()
  })
  it('rejects identity overrides and missing consent before making any request', async () => {
    for (const bad of [
      { ...request, userId: id },
      { ...request, confirmed: false },
      { ...request, versionId: 'draft' }
    ]) {
      await expect(registry.execute(command, bad, context)).resolves.toMatchObject({ code: 'bad_request' })
    }
    expect(http.post).not.toHaveBeenCalled()
  })
  it('routes the validated consent to normal authenticated host HTTP', async () => {
    await expect(registry.execute(command, request, context)).resolves.toEqual({
      success: true,
      data: { url: 'one-time-url' }
    })
    const { action, ...body } = request
    expect(http.post).toHaveBeenCalledWith(expect.stringMatching(/\/artifacts\/token-shares$/), body)
  })
})
