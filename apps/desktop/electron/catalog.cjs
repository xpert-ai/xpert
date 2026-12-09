const { projectTemplateOverview } = require('./template-overview.cjs')
const { projectTemplateReadiness } = require('./template-readiness.cjs')
const { localizedText } = require('./i18n/index.mjs')
const { parseBusinessArea } = require('./business-area.cjs')
const { parseAvatarUrl } = require('./avatar-url.cjs')
const { applicationToolsets, selectedApplicationToolsets } = require('./application-toolsets.cjs')
const { modelOptions: projectModelOptions } = require('./model-options.cjs')
// A narrow marketplace boundary: credentials, template DSL and plugin configuration stay in the host.
module.exports.createCatalogMethods = function createCatalogMethods(ClientError) {
  const text = (value) => (typeof value === 'string' ? value : '')
  const strings = (value) => (Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [])
  const required = (value, label, max = 256) => {
    if (typeof value !== 'string' || !value.trim() || value.length > max)
      throw new ClientError('Invalid {{label}}.', 400, { label })
    return value.trim()
  }
  const list = (value) => {
    if (!Array.isArray(value)) throw new ClientError('Invalid catalog response.', 502)
    return value
  }
  // Use the same role lookup as managed template import, including custom default models.
  const hasPrimaryLanguageModel = async (service) => {
    const primary = await service.request('/api/copilot/availables/primary')
    return Boolean(
      text(primary?.id).trim() &&
      text(primary?.copilotModel?.model).trim() &&
      (text(primary?.copilotModel?.modelType).trim() || 'llm') === 'llm'
    )
  }
  const choice = (value, values) => {
    if (!values.includes(value)) throw new ClientError('Invalid catalog status. Please refresh.', 502)
    return value
  }
  const avatar = (value) => ({
    avatarUrl: parseAvatarUrl(value?.url),
    avatarEmoji:
      typeof value?.emoji?.id === 'string'
        ? { id: value.emoji.id, unified: typeof value.emoji.unified === 'string' ? value.emoji.unified : null }
        : null
  })
  const screenshots = (value, webUrl) => {
    const images = strings(value).flatMap((entry) => {
      const source = entry.trim()
      if (/^data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml);base64,[a-z\d+/]+={0,2}$/i.test(source)) return [source]
      // Local plugin assets are resolved by the API; host-relative assets belong to the configured web app.
      if (!/^https?:\/\//i.test(source) && !/^\/(?![\/\\])/.test(source)) return []
      try {
        const url = new URL(source, webUrl)
        if (url.username || url.password) return []
        if (
          url.protocol === 'https:' ||
          (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))
        )
          return [url.href]
      } catch {
        // Invalid image metadata must not prevent the application catalog from loading.
      }
      return []
    })
    return [...new Set(images)]
  }
  const expert = (value, locale) => {
    const xpert = value?.xpert
    return {
      kind: 'experts',
      imageRevision: text(xpert?.updatedAt),
      hasCardAvatar: value.hasCardAvatar === true,
      id: required(xpert?.id, 'Expert ID'),
      name: (locale?.startsWith('zh') ? text(xpert.titleCN) : '') || text(xpert.title) || text(xpert.name),
      description: localizedText(value.marketplace?.summary, locale) || localizedText(xpert.description, locale),
      publisher:
        text(xpert.createdBy?.fullName) ||
        [text(xpert.createdBy?.firstName), text(xpert.createdBy?.lastName)].filter(Boolean).join(' ') ||
        text(xpert.createdBy?.name) ||
        text(xpert.createdBy?.username),
      ...avatar(xpert.avatar),
      businessArea: parseBusinessArea(xpert.businessArea),
      categories: [
        ...strings(value.marketplace?.businessCategories),
        ...(value.marketplace?.featured ? ['featured'] : [])
      ],
      tags: strings(value.marketplace?.technical?.categories),
      access: choice(value.accessStatus, ['owned', 'accessible', 'approved', 'requested', 'not_requested', 'rejected'])
    }
  }
  // Renderer identity is only a stale-form guard. The session supplies request scope.
  const organizationTarget = (service, input) => {
    if (
      input?.installationScope !== 'organization' ||
      !input.organizationId ||
      input.organizationId !== service.profile?.organizationId
    )
      throw new ClientError('The session changed. Please retry.', 409)
    return {
      pluginName: required(input.pluginName, 'Plugin name'),
      appName: required(input.appName, 'App name'),
      installationScope: 'organization'
    }
  }
  const organizationFields = (config, locale) =>
    list(config.organizationSetup ?? []).map((field) => {
      const key = required(field?.key, 'Field key', 64)
      const label = localizedText(field.label, locale) || key
      if (field.kind === 'approvers')
        return {
          kind: field.kind,
          key,
          label,
          projectRoles: strings(field.projectRoles).map((role) => choice(role, ['owner', 'manager', 'editor']))
        }
      if (field.kind === 'members') return { kind: field.kind, key, label, optional: field.optional === true }
      return {
        kind: choice(field.kind, ['analytics']),
        key,
        label,
        providerId: required(field.providerId, 'Query provider'),
        requiredNumericFields: strings(field.requiredNumericFields)
      }
    })
  const applicationIcon = (icon, webUrl) => {
    if (typeof icon?.value !== 'string') return null
    if (icon.type === 'emoji') return { type: 'emoji', value: icon.value.slice(0, 64) }
    // SVG remains an isolated image document, never markup in the renderer DOM.
    const source =
      icon.type === 'svg'
        ? `data:image/svg+xml;base64,${Buffer.from(icon.value).toString('base64')}`
        : icon.type === 'image'
          ? screenshots([icon.value], webUrl)[0]
          : null
    const image = parseAvatarUrl(source)
    return image ? { type: 'image', value: image } : null
  }
  const installationScopes = (app) => {
    const value = app?.config?.scope ?? app?.scope
    const choices = Array.isArray(value) ? value : [value]
    return [...new Set(choices.filter((item) => ['organization', 'personal', 'tenant'].includes(item)))]
  }
  const application = (value, locale, webUrl) => {
    const localized = (value) => localizedText(value, locale)
    const app = value?.application
    const presentation = app?.config?.presentation
    return {
      kind: 'applications',
      imageRevision: text(value.imageRevision),
      hasCardImages: value.hasCardImages === true,
      icon: applicationIcon(app?.icon, webUrl),
      id: required(app?.id, 'App ID'),
      pluginName: required(app.pluginName, 'Plugin name'),
      appName: required(app.appName, 'App name'),
      installationScope: value.status?.installationScope ?? app.scope,
      installationScopes: installationScopes(app),
      name: localized(app.displayName),
      description: localized(presentation?.tagline) || localized(app.description),
      screenshots: screenshots(presentation?.screenshots, webUrl),
      publisher: text(presentation?.developer) || text(app.pluginName),
      ...avatar(null),
      categories: [
        ...(value.marketplace?.category ? [text(value.marketplace.category)] : []),
        ...(value.marketplace?.featured ? ['featured'] : [])
      ],
      tags: strings(value.marketplace?.tags),
      status: choice(value.status?.status, [
        'ready',
        'not_installed',
        'configuring',
        'initializing',
        'degraded',
        'failed'
      ]),
      botId: text(value.status?.xpertId) || null,
      initializationAccess: text(value.status?.initializationAccess),
      composition: Array.isArray(value.composition)
        ? value.composition.map((item) => ({
            key: required(item.key, 'Composition key'),
            kind: choice(item.kind, ['assistant', 'workspace', 'knowledgebase']),
            role: item.role === undefined ? undefined : choice(item.role, ['primary', 'specialist', 'standalone']),
            title: localized(item.title)
          }))
        : [],
      summary: localized(presentation?.initializationSummary),
      steps: Array.isArray(presentation?.initializationSteps)
        ? presentation.initializationSteps.map(localized).filter(Boolean)
        : []
    }
  }
  const template = (value, locale) => ({
    catalogAvatarId:
      value.avatar?.url?.split('?')[0] === `/api/xpert-template/catalog-avatar/${encodeURIComponent(value.id)}`
        ? value.id
        : undefined,
    kind: 'templates',
    id: required(value?.id, 'Template ID'),
    name: localizedText(value.title, locale) || text(value.name),
    description: localizedText(value.description, locale),
    publisher: text(value.pluginDisplayName) || text(value.pluginName) || 'Xpert',
    ...avatar(value.avatar),
    categories: value.category ? [text(value.category)] : [],
    tags: [],
    source: text(value.source) || 'builtin'
  })
  const scope = (service) => {
    if (!service.profile?.organizationId) throw new ClientError('Select an organization first.', 403)
  }
  const modelOptions = (value, locale) => projectModelOptions(value, locale, ClientError)
  const preflightReasons = {
    organization_scope_required: 'Select an organization first.',
    role_required: 'Organization administrator access is required to install this app.',
    scope_not_supported: 'This app cannot be installed in the current scope.',
    primary_model_required: "Configure the organization's primary model in Xpert.",
    embedding_model_required: 'Configure an available embedding model in Xpert.',
    vision_model_required: 'Configure an available vision model in Xpert.',
    toolset_provider_required: 'Install the required tool provider plugin in Xpert, then refresh settings.',
    toolset_configuration_required: 'Select or configure the tools required for installation.'
  }
  const templateCapabilities = (input) => {
    const value = input?.capabilities ?? []
    if (!Array.isArray(value) || value.some((key) => typeof key !== 'string' || !key.trim()))
      throw new ClientError('Invalid template capabilities.', 400)
    return [...new Set(value)]
  }
  const templateCheck = async (service, id, capabilities, workspaceId) => {
    let check
    try {
      check = await service.request(
        `/api/xpert-template/${encodeURIComponent(id)}/setup?${new URLSearchParams({
          capabilities: capabilities.join(','),
          ...(workspaceId ? { workspaceId } : {})
        })}`
      )
    } catch (error) {
      // Older/OSS servers retain their default-model installation flow. Never
      // silently discard an explicitly selected capability on those servers.
      if (error.status === 404 && !capabilities.length) return null
      throw error
    }
    if (
      typeof check?.canInstall !== 'boolean' ||
      !Array.isArray(check.requiredModelFeatures) ||
      !Array.isArray(check.optionalCapabilities) ||
      !Array.isArray(check.models)
    )
      throw new ClientError('Invalid installation check response.', 502)
    return check
  }
  return {
    ...require('./template-installations.cjs').createTemplateInstallationMethods(ClientError),
    async catalogAvatar(id) {
      scope(this)
      const result = await this.request(
        `/api/xpert-template/catalog-avatar/${encodeURIComponent(required(id, 'template id'))}`
      )
      return parseAvatarUrl(result?.url)
    },
    async cardImages(input) {
      scope(this)
      if (input?.kind === 'experts') {
        const id = encodeURIComponent(required(input.id, 'Expert ID'))
        const { url } = await this.request(`/api/xpert-marketplace/${id}/card-avatar`)
        return { avatar: parseAvatarUrl(url) }
      }
      if (input?.kind !== 'applications') throw new ClientError('Invalid catalog type.')
      const query = new URLSearchParams({
        pluginName: required(input.pluginName, 'Plugin name'),
        appName: required(input.appName, 'App name')
      })
      const result = await this.request('/api/plugin-applications/catalog/images?' + query)
      return {
        cover: screenshots([result.cover], this.config.webUrl)[0],
        icon: screenshots([result.icon], this.config.webUrl)[0]
      }
    },
    async expertCatalogPage({ offset }) {
      scope(this)
      if (!Number.isSafeInteger(offset) || offset < 0) throw new ClientError('Invalid catalog pagination.')
      const response = await this.request(`/api/xpert-marketplace?take=100&skip=${offset}&sort=updated&view=cards`)
      const items = list(response?.items).map((item) => expert(item, this.config.locale))
      if (!Number.isSafeInteger(response.total) || response.total < 0)
        throw new ClientError('Invalid catalog pagination.', 502)
      return {
        items,
        total: response.total,
        nextOffset: items.length && offset + items.length < response.total ? offset + items.length : null
      }
    },
    async templateCatalogPage(input = {}) {
      scope(this)
      const offset = Number.isSafeInteger(input.offset) && input.offset >= 0 ? input.offset : 0
      const page = await this.request(`/api/xpert-template/catalog?assistantsOnly=true&limit=48&offset=${offset}`)
      const entries = list(page?.items)
      if (typeof page.total !== 'number') throw new ClientError('Invalid catalog pagination.', 502)
      return {
        items: entries.map((item) => template(item, this.config.locale)),
        nextOffset: entries.length && offset + entries.length < page.total ? offset + entries.length : null
      }
    },
    async listCatalog(kind) {
      scope(this)
      if (kind === 'applications') {
        let rows
        try {
          rows = list(await this.request('/api/plugin-applications/catalog/cards'))
        } catch (error) {
          if (error.status !== 404) throw error
          // Servers predating cards still expose personal installation state independently of presentation.
          rows = list(await this.request('/api/plugin-applications/catalog'))
          if (rows.some((item) => installationScopes(item.application).includes('personal'))) {
            const statuses = list(await this.request('/api/plugin-applications/status?installationScope=personal'))
            const personal = new Map(statuses.map((status) => [status.appId, status]))
            rows = rows.map((item) =>
              installationScopes(item.application).includes('personal') && personal.has(item.application.id)
                ? { ...item, status: personal.get(item.application.id) }
                : item
            )
          }
        }
        return rows.map((item) => application(item, this.config.locale, this.config.webUrl))
      }
      if (!['experts', 'templates'].includes(kind)) throw new ClientError('Invalid catalog type.')
      const items = []
      let offset = 0
      while (true) {
        if (kind === 'experts') {
          const page = await this.expertCatalogPage({ offset })
          items.push(...page.items)
          if (page.nextOffset === null) return items
          offset = page.nextOffset
          continue
        }
        const page = await this.request(`/api/xpert-template/catalog?limit=100&offset=${offset}`)
        const entries = list(page?.items)
        if (typeof page.total !== 'number') throw new ClientError('Invalid catalog pagination.', 502)
        items.push(...entries)
        offset += entries.length
        if (!entries.length || offset >= page.total) break
      }
      return items
        .filter((item) => !item.hasApplication && !item.application && ['agent', 'copilot'].includes(item.type))
        .map((item) => template(item, this.config.locale))
    },
    async requestExpertAccess(input) {
      scope(this)
      const id = required(input?.id, 'Expert ID')
      const reason = required(input?.reason, 'Request details', 500)
      const current = expert(await this.request(`/api/xpert-marketplace/${encodeURIComponent(id)}`), this.config.locale)
      if (!['not_requested', 'rejected'].includes(current.access)) return current
      await this.request(`/api/xpert-marketplace/${encodeURIComponent(id)}/access-requests`, {
        method: 'POST',
        body: { reason }
      })
      return expert(await this.request(`/api/xpert-marketplace/${encodeURIComponent(id)}`), this.config.locale)
    },
    async applicationSetup(input) {
      scope(this)
      const pluginName = required(input?.pluginName, 'Plugin name')
      const appName = required(input?.appName, 'App name')
      const parameters = { pluginName, appName }
      if (input?.installationScope !== undefined)
        parameters.installationScope = choice(input.installationScope, ['organization', 'personal', 'tenant'])
      const detail = await this.request(`/api/plugin-applications/detail?${new URLSearchParams(parameters)}`, {
        scope: 'organization',
        includeServerMessage: true
      })
      const check = detail?.preflight
      if (!check || typeof check.canInitialize !== 'boolean')
        throw new ClientError('Invalid installation check response.', 502)
      const primaryModels = modelOptions(check.primaryModels, this.config.locale)
      const embeddingModels = modelOptions(check.embeddingModels, this.config.locale)
      const visionModels = modelOptions(check.visionModels, this.config.locale)
      return {
        application: application(detail, this.config.locale, this.config.webUrl),
        canInitialize: check.supported === true && check.canInitialize,
        canConfigure: check.supported === true && detail.status?.initializationAccess === 'allowed',
        canDiscardConfiguration: detail.status?.canDiscardConfiguration === true,
        notificationChannels: detail.application.config?.notifications?.channels,
        organizationFields:
          (detail.status?.installationScope ?? detail.application.scope) === 'organization'
            ? organizationFields(detail.application.config ?? {}, this.config.locale)
            : [],
        toolsetRequirements: applicationToolsets(check.toolsetRequirements, this.config.locale, ClientError),
        reason:
          preflightReasons[check.reason] ||
          (check.canInitialize ? '' : 'This app cannot be installed. Check the platform settings.'),
        primaryModels,
        embeddingModels,
        visionModels,
        requirePrimary: check.modelRequirements?.primary === true,
        requireEmbedding: check.modelRequirements?.embedding === true,
        requireVision: check.modelRequirements?.vision === true,
        embeddingLabel: localizedText(check.modelRequirements?.embeddingLabel, this.config.locale) || 'Embedding model',
        visionLabel: localizedText(check.modelRequirements?.visionLabel, this.config.locale) || 'Vision model',
        defaultPrimaryModelId: primaryModels.find((item) => item.id === check.defaultPrimaryModelId)?.id || '',
        defaultEmbeddingModelId: embeddingModels.find((item) => item.id === check.defaultEmbeddingModelId)?.id || '',
        defaultVisionModelId: visionModels.find((item) => item.id === check.defaultVisionModelId)?.id || ''
      }
    },
    async applicationNotificationSettings(input) {
      scope(this)
      const parameters = {
        pluginName: required(input?.pluginName, 'Plugin name'),
        appName: required(input?.appName, 'App name')
      }
      if (input?.installationScope !== undefined)
        parameters.installationScope = choice(input.installationScope, ['organization', 'personal', 'tenant'])
      return this.request(`/api/plugin-applications/notification-settings?${new URLSearchParams(parameters)}`, {
        scope: 'organization',
        includeServerMessage: true
      })
    },
    async saveApplicationNotificationSettings(input) {
      scope(this)
      return this.request('/api/plugin-applications/notification-settings', {
        method: 'PUT',
        scope: 'organization',
        includeServerMessage: true,
        body: {
          pluginName: required(input?.pluginName, 'Plugin name'),
          appName: required(input?.appName, 'App name'),
          installationScope: choice(input.installationScope, ['organization', 'personal', 'tenant']),
          notifications: input.notifications
        }
      })
    },
    async applicationOrganizationSettings(input) {
      const target = organizationTarget(this, input)
      const form = await this.request('/api/plugin-applications/organization-settings?' + new URLSearchParams(target), {
        scope: 'organization',
        includeServerMessage: true
      })
      const bootstrap = form?.modelSetup?.bootstrap
      if (bootstrap) {
        bootstrap.modes = bootstrap.modes.map(({ id, label }) => ({
          id,
          label: localizedText(label, this.config.locale) || id
        }))
      }
      return form
    },
    async applicationOrganizationModelSetup(input) {
      const target = organizationTarget(this, input)
      const op = input.operation
      if (
        !op ||
        ![
          'connections',
          'models',
          'preview',
          'confirm',
          'bootstrap-workspaces',
          'bootstrap-sources',
          'bootstrap-plan',
          'bootstrap-apply'
        ].includes(op.step)
      )
        throw new ClientError('Invalid model setup operation.', 400)
      const body = { ...target, step: op.step }
      if (op.step !== 'connections') body.integrationId = required(op.integrationId, 'Connection ID', 128)
      if (op.step === 'preview' || op.step === 'confirm') {
        body.modelId = required(op.modelId, 'Model ID', 160)
        body.revision = op.revision
      }
      if (['bootstrap-sources', 'bootstrap-plan', 'bootstrap-apply'].includes(op.step))
        body.workspaceId = required(op.workspaceId, 'Workspace ID', 128)
      if (op.step === 'bootstrap-plan' || op.step === 'bootstrap-apply') {
        body.dataSourceId = required(op.dataSourceId, 'Data source ID', 128)
        body.mode = required(op.mode, 'Mode', 64)
        body.revision = op.revision
        if (!Array.isArray(op.userIds) || !op.userIds.length || op.userIds.length > 50)
          throw new ClientError('Select between 1 and 50 organization members.', 400)
        body.userIds = op.userIds.map((id) => required(id, 'User ID', 128))
      }
      if (op.step === 'confirm' || op.step === 'bootstrap-apply')
        body.receipt = required(op.receipt, 'Preview receipt', 64)
      return this.request('/api/plugin-applications/organization-settings/model', {
        method: 'POST',
        scope: 'organization',
        includeServerMessage: true,
        timeout: 100000,
        body
      })
    },
    async saveApplicationOrganizationSettings(input) {
      const target = organizationTarget(this, input)
      return this.request('/api/plugin-applications/organization-settings', {
        method: 'PUT',
        scope: 'organization',
        includeServerMessage: true,
        timeout: 180000,
        body: { ...target, organizationSettings: input.organizationSettings }
      })
    },
    async initializeApplication(input) {
      const setup = await this.applicationSetup(input)
      if (setup.application.status === 'ready' && setup.application.botId) return { botId: setup.application.botId }
      if (!setup.canInitialize) throw new ClientError(setup.reason, 403)
      if (setup.application.status === 'initializing')
        throw new ClientError('The app is installing. Refresh shortly.', 409)
      const body = {
        pluginName: setup.application.pluginName,
        appName: setup.application.appName,
        ...(setup.application.installationScope ? { installationScope: setup.application.installationScope } : {}),
        operationId: required(input?.operationId, 'Installation operation ID', 128)
      }
      for (const [field, options, needed] of [
        ['primaryModelId', setup.primaryModels, setup.requirePrimary],
        ['embeddingModelId', setup.embeddingModels, setup.requireEmbedding],
        ['visionModelId', setup.visionModels, setup.requireVision]
      ]) {
        if (field === 'primaryModelId' && !needed) continue
        const id = input?.[field]
        if (id && !options.some((item) => item.id === id))
          throw new ClientError('The selected model is no longer available. Select another model.')
        if (needed && !id) throw new ClientError('Select the models required for installation.')
        if (id) body[field] = id
      }
      if (input?.notifications) body.notifications = input.notifications
      const toolsets = selectedApplicationToolsets(input?.toolsets, setup.toolsetRequirements, ClientError)
      if (toolsets.length || input?.toolsets !== undefined) body.toolsets = toolsets
      if (setup.organizationFields.length) {
        organizationTarget(this, input)
        if (!input.organizationSettings) throw new ClientError('Complete the organization settings.', 400)
        body.organizationSettings = input.organizationSettings
      }
      // Only the installation choice from fresh preflight is forwarded; owner and resource IDs remain server-owned.
      const result = await this.request('/api/plugin-applications/initialize', {
        method: 'POST',
        body,
        timeout: 180000,
        scope: 'organization',
        includeServerMessage: true
      })
      if (result?.status !== 'ready' || !result.xpertId)
        throw new ClientError('The app is not ready yet. Refresh the catalog to check its status.', 409)
      return { botId: required(result.xpertId, 'Assistant ID') }
    },
    async discoveryWorkspaces() {
      scope(this)
      const result = await this.request('/api/xpert-workspace/my?purpose=runtime', { scope: 'organization' })
      return list(result?.items)
        .filter(
          (item) =>
            item.organizationId === this.profile.organizationId &&
            (item.capabilities?.canRead || item.capabilities?.canRun)
        )
        .map((item) => ({
          id: required(item.id, 'Workspace ID'),
          name: text(item.name),
          canWrite: item.capabilities?.canWrite === true,
          canManage: item.capabilities?.canManage === true
        }))
    },
    async templateWorkspaces() {
      scope(this)
      const result = await this.request('/api/xpert-workspace/my?purpose=authoring', { scope: 'organization' })
      return list(result?.items)
        .filter((item) => item.capabilities?.canWrite === true)
        .map((item) => ({
          id: required(item.id, 'Workspace ID'),
          name: text(item.name)
        }))
    },
    async templateCatalogItem(input) {
      const id = required(input?.id, 'Template ID')
      return template(
        await this.request(`/api/xpert-template/${encodeURIComponent(id)}`, { scope: 'organization' }),
        this.config.locale
      )
    },
    async templateOverview(input) {
      scope(this)
      const id = required(input?.id, 'Template ID')
      return projectTemplateOverview(
        await this.request(`/api/xpert-template/${encodeURIComponent(id)}/overview`),
        ClientError
      )
    },
    async templateSetup(input) {
      const workspaces = await this.templateWorkspaces()
      const check = input?.id
        ? await templateCheck(this, required(input.id, 'Template ID'), templateCapabilities(input), input.workspaceId)
        : null
      return {
        workspaces,
        hasPrimaryLanguageModel:
          check?.requiresModel || check?.requiredModelFeatures.length ? false : await hasPrimaryLanguageModel(this),
        ...(check
          ? {
              preflight: {
                readiness: projectTemplateReadiness(check.readiness, ClientError),
                canInstall: check.canInstall,
                reason: text(check.reason),
                requiresModel: check.requiresModel === true || check.requiredModelFeatures.length > 0,
                optionalCapabilities: check.optionalCapabilities.map((option) => ({
                  key: required(option.key, 'Capability'),
                  label: text(option.label),
                  description: text(option.description)
                })),
                defaultModelId: text(check.defaultModelId),
                realtimeModels: check.realtimeModels?.map(({ voices, defaultVoice, ...model }) => ({
                  ...modelOptions([model], this.config.locale)[0],
                  voices,
                  defaultVoice
                })),
                models: modelOptions(check.models, this.config.locale).map((option) => {
                  const model = check.models.find((item) => item.id === option.id)?.copilotModel
                  return {
                    ...option,
                    copilotModel: {
                      copilotId: required(model?.copilotId, 'Model provider'),
                      model: required(model?.model, 'Model'),
                      modelType: 'llm'
                    }
                  }
                })
              }
            }
          : {})
      }
    },
    async installTemplate(input) {
      scope(this)
      const id = required(input?.id, 'Template ID')
      const workspaceId = required(input?.workspaceId, 'Workspace ID')
      const title = required(input?.title, 'Assistant name', 100)
      if (input.prompt !== undefined && (typeof input.prompt !== 'string' || input.prompt.length > 32000))
        throw new ClientError('Invalid assistant settings.')
      const workspaces = await this.templateWorkspaces()
      if (!workspaces.some((item) => item.id === workspaceId))
        throw new ClientError('You do not have edit access to this workspace.', 403)
      const detail = await this.request(`/api/xpert-template/${encodeURIComponent(id)}`)
      if (detail?.application || !['agent', 'copilot'].includes(detail?.type))
        throw new ClientError('Install this resource from the Apps tab.')
      const capabilities = templateCapabilities(input)
      const check = await templateCheck(this, id, capabilities)
      if (check && !check.canInstall)
        throw new ClientError(text(check.reason) || 'The template is not ready to install.', 400)
      const requiresModel = check?.requiresModel === true || check?.requiredModelFeatures.length > 0
      const model = requiresModel ? check.models.find((option) => option.id === input?.modelId)?.copilotModel : null
      if (requiresModel && !model) throw new ClientError('Select a compatible model for this assistant.', 400)
      if (!model && !(await hasPrimaryLanguageModel(this)))
        throw new ClientError(
          'No authorized primary language model is configured for this organization. Ask an administrator to set a default primary model in Xpert and grant access, then refresh settings.',
          403
        )
      const result = await this.request(`/api/xpert-template/${encodeURIComponent(id)}/install`, {
        method: 'POST',
        body: {
          workspaceId,
          publish: true,
          basic: {
            title,
            realtimeVoice: input.realtimeVoice,
            ...(input.prompt !== undefined ? { prompt: input.prompt } : {}),
            ...(model
              ? {
                  copilotModel: {
                    copilotId: required(model.copilotId, 'Model provider'),
                    model: required(model.model, 'Model'),
                    modelType: 'llm'
                  }
                }
              : {})
          },
          ...(capabilities.length ? { capabilities } : {})
        },
        timeout: 180000,
        retry: false
      })
      return { botId: required(result?.xpert?.id, 'Installed assistant ID') }
    }
  }
}
