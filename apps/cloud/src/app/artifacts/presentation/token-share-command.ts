import { ARTIFACT_TOKEN_SHARE_MANAGE_COMMAND } from '@xpert-ai/contracts'
import type { HttpClient } from '@angular/common/http'
import { firstValueFrom } from 'rxjs'
import { z } from 'zod/v3'
import { API_PREFIX } from '../../@core/state'
import type { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'

const source = { artifactId: z.string().uuid(), versionId: z.string().uuid() }
const request = z.discriminatedUnion('action', [
  z.object({ action: z.literal('inspect'), ...source }).strict(),
  z
    .object({
      action: z.literal('create'),
      ...source,
      expectedLinkId: z.string().uuid().nullable(),
      expiresAt: z.string().datetime({ offset: true }).nullable(),
      confirmed: z.literal(true)
    })
    .strict(),
  z.object({ action: z.literal('revoke'), artifactId: z.string().uuid(), expectedLinkId: z.string().uuid() }).strict()
])

/** Login credentials stay in the host. Embedded/group sessions cannot issue transferable data grants. */
export function registerArtifactTokenShareCommand(
  registry: ViewClientCommandRegistry,
  http: Pick<HttpClient, 'get' | 'post'>
) {
  return registry.register(ARTIFACT_TOKEN_SHARE_MANAGE_COMMAND, async (payload, context) => {
    if (
      context.hostType !== 'agent' ||
      !context.runtimeScope?.projectId ||
      context.runtimeScope.groupId ||
      !context.manifest?.clientCommands?.some((command) => command.key === ARTIFACT_TOKEN_SHARE_MANAGE_COMMAND)
    )
      return { success: false, code: 'forbidden' }
    const parsed = request.safeParse(payload)
    if (!parsed.success) return { success: false, code: 'bad_request' }
    const { action, ...input } = parsed.data
    const endpoint = `${API_PREFIX}/artifacts/token-shares`
    const data =
      action === 'inspect' && 'versionId' in input
        ? await firstValueFrom(
            http.get(endpoint, { params: { artifactId: input.artifactId, versionId: input.versionId } })
          )
        : await firstValueFrom(http.post(action === 'revoke' ? `${endpoint}/revoke` : endpoint, input))
    return { success: true, data }
  })
}
