// Resolve local copies to their shared Assistant; the API enforces live authoring access for every operation.
function createAssistantManagementMethods(ClientError) {
  function assistant(service, input) {
    const bot = service.bots.find((item) => item.id === input?.botId)
    if (!service.profile?.organizationId || !bot)
      throw new ClientError('Select a Bot in the current workspace first.', 403)
    return encodeURIComponent(bot.assistantId || bot.id)
  }
  return {
    async assistantManagement(input) {
      const id = assistant(this, input)
      try {
        const result = await this.request(`/api/xpert/${id}/management`, { scope: 'organization' })
        if (result?.canManage !== true || typeof result.name !== 'string' || typeof result.archived !== 'boolean')
          throw new ClientError('Invalid service response. Check the API URL.', 502)
        return { canManage: true, name: result.name, archived: result.archived }
      } catch (error) {
        if (error.status === 403) return { canManage: false }
        throw error
      }
    },
    async archiveAssistant(input) {
      const id = assistant(this, input)
      const result = await this.request(`/api/xpert/${id}/archive`, {
        method: 'POST',
        scope: 'organization',
        retry: false,
        body: {}
      })
      if (result?.archived !== true || typeof result.triggerCleanupComplete !== 'boolean')
        throw new ClientError('The operation result is not confirmed. Refresh before retrying.', 502)
      return result
    },
    async deleteAssistant(input) {
      const id = assistant(this, input)
      const generation = this.generation
      const current = await this.assistantManagement(input)
      if (generation !== this.generation) throw new ClientError('The session changed. Please retry.', 409)
      if (!current.canManage) throw new ClientError('Managing this assistant requires workspace edit access.', 403)
      if (!current.name || input.confirmation !== current.name)
        throw new ClientError('Enter the assistant name to confirm permanent deletion.')
      await this.request(`/api/xpert/${id}`, { method: 'DELETE', scope: 'organization', retry: false })
      return { deleted: true }
    }
  }
}
module.exports = { createAssistantManagementMethods }
