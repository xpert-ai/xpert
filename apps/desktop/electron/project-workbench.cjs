// Resolve the Assistant from authorized Project bindings, never from the sidebar or a View payload.
const { parseProjectNavigation } = require('./project-navigation.mjs')
const id = (value) => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,200}$/.test(value)
const viewKey = 'platform.project-tasks__timeline'

const { workbenchScope } = require('./workbench-scope.cjs')

function createProjectWorkbenchMethods(ClientError) {
  const unavailable = () => new ClientError('This project view is not available. Check access and retry.', 403)

  // Resolve an instance-only intent once. Keep the resulting round in the source so
  // session renewal and history cannot silently jump to a later round.
  async function resolveCurrentRound(target, read) {
    const seen = new Set()
    const query = new URLSearchParams({ limit: '100' })
    for (;;) {
      const page = await read(`${target.pipelineInstanceId}/rounds?${query}`)
      if (!Array.isArray(page?.items)) throw unavailable()
      const current = page.items.filter((round) => round?.current === true)
      if (current.length) {
        if (current.length !== 1 || !current[0].id) throw unavailable()
        const resolved = parseProjectNavigation({ ...target, pipelineRoundId: current[0].id })
        if (!resolved) throw unavailable()
        return resolved
      }
      if (!id(page.next) || seen.has(page.next)) throw unavailable()
      seen.add(page.next)
      query.set('after', page.next)
    }
  }

  return {
    async resolveProjectWorkbench(input) {
      const intent = parseProjectNavigation(input)
      if (!intent) throw new ClientError('Unsupported operation.', 400)
      const { organizationId, request } = workbenchScope(this, intent, ClientError)
      const generation = this.generation
      const read = async (path) => {
        const result = await this.request(
          `/api/xpert-project/${encodeURIComponent(intent.projectId)}/pipelines/${path}`,
          request
        )
        if (generation !== this.generation) throw new ClientError('The workspace changed. Please retry.', 409)
        return result
      }
      const target =
        intent.pipelineInstanceId && !intent.pipelineRoundId ? await resolveCurrentRound(intent, read) : intent
      const query = new URLSearchParams()
      for (const key of ['pipelineInstanceId', 'pipelineRoundId', 'pipelineNodeId'])
        if (target[key]) query.set(key, target[key])
      const result = await read(`workbench-navigation?${query}`)
      if (
        result?.projectId !== target.projectId ||
        result.organizationId !== organizationId ||
        !id(result.assistant?.id) ||
        typeof result.assistant.name !== 'string' ||
        result.view?.viewKey !== viewKey ||
        result.view.parameters?.initialTab !== 'pipeline' ||
        ['pipelineInstanceId', 'pipelineRoundId', 'pipelineNodeId'].some(
          (key) => result.view.parameters[key] !== target[key]
        )
      )
        throw unavailable()
      return {
        assistantId: result.assistant.id,
        projectId: target.projectId,
        organizationId,
        viewKey,
        parameters: { initialTab: 'pipeline', ...Object.fromEntries(query) },
        source: { ...target, organizationId },
        bot: {
          id: result.assistant.id,
          assistantId: result.assistant.id,
          name: result.assistant.name,
          description: '',
          avatarUrl: null,
          avatarEmoji: null
        }
      }
    }
  }
}
module.exports = { createProjectWorkbenchMethods }
