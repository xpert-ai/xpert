// Project Views use the same server manifests as Cloud. Credentials stay in the host;
// each bridge call rechecks the organization, session generation and current manifest.
const { randomUUID } = require('node:crypto')
const { z } = require('zod/v3')
const { createEntry } = require('./profile-entry.cjs')
const { contentViews, contentCommand, contentFile } = require('./project-content.cjs')
const { platformCommandUrl } = require('./workbench-platform.mjs')
const sessions = new WeakMap()
const enc = encodeURIComponent
const scope = z.object({ organizationId: z.string().uuid(), projectId: z.string().uuid() }).strict()
const slots = {
  'platform.workspace-files__files': 'project.files',
  'platform.project-tasks__timeline': 'task.management',
  'platform.project-configuration__configuration': 'project.configuration',
  'platform.agent-results__results': 'task.management',
  'platform.coding-execution__execution': 'task.management'
}
const scalar = z.union([z.string().max(4000), z.number().finite(), z.boolean(), z.null()])
const parameters = z
  .record(z.union([scalar, z.array(scalar).max(100)]))
  .refine((v) => JSON.stringify(v).length <= 12000)
const location = z.object({
  viewKey: z.string().max(256),
  selectionId: z.string().uuid().optional(),
  parameters: parameters.optional()
})
const projectApplicationNavigation = z
  .object({
    target: z.literal('project.application'),
    projectId: z.string().uuid(),
    pipelineInstanceId: z.string().uuid().optional(),
    pipelineRoundId: z.string().uuid().optional(),
    pipelineNodeId: z.string().uuid().optional()
  })
  .strict()
const navigation = z
  .discriminatedUnion('target', [
    location
      .extend({
        target: z.literal('assistant.project'),
        projectId: z.string().uuid(),
        xpertId: z.string().uuid().nullish(),
        conversationId: z.string().uuid().optional()
      })
      .strict(),
    z
      .object({
        target: z.enum(['assistant.conversation', 'assistant.execution']),
        xpertId: z.string().uuid().nullish(),
        parameters: parameters.optional(),
        conversationId: z.string().uuid(),
        threadId: z.string().optional(),
        projectId: z.string().uuid().optional(),
        executionId: z.string().uuid().optional()
      })
      .strict(),
    z.object({ target: z.literal('project.pipelines'), projectId: z.string().uuid() }).strict(),
    projectApplicationNavigation
  ])
  .superRefine((value, ctx) => {
    if (value.target !== 'project.application') return
    const focus = [value.pipelineInstanceId, value.pipelineRoundId, value.pipelineNodeId]
    if (focus.some((item) => item !== undefined) && focus.some((item) => item === undefined)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Pipeline focus must be complete' })
    }
  })
function createProjectViewMethods(ClientError) {
  const reject = () => {
    throw new ClientError('This project view is not available. Check access and retry.', 403)
  }
  function parse(schema, value) {
    const result = schema.safeParse(value)
    if (!result.success) throw new ClientError('Invalid input.', 400)
    return result.data
  }
  function context(service, input) {
    const value = parse(scope, input)
    const generation = service.generation
    const identity = service.profile?.user?.id
    const current = () => {
      if (
        !service.credentials ||
        !identity ||
        service.profile?.user?.id !== identity ||
        value.organizationId !== service.profile?.organizationId ||
        generation !== service.generation
      )
        reject()
    }
    current()
    const request = async (path, options) => {
      current()
      const value = await service.request(path, { scope: 'organization', includeServerMessage: true, ...options })
      current()
      return value
    }
    return { ...value, generation, current, request }
  }
  function store(service) {
    if (!sessions.has(service)) sessions.set(service, new Map())
    return sessions.get(service)
  }
  async function manifest(context, key, content = false) {
    if (content) {
      const view = (await contentViews(context, reject)).find((view) => view.key === key)
      if (!view) reject()
      return view
    }
    const slot = Object.hasOwn(slots, key) && slots[key]
    if (!slot) reject()
    const result = await context.request(`/api/view-hosts/project/${context.projectId}/slots/${slot}/views`)
    if (!Array.isArray(result)) reject()
    const view = result.find(
      (view) => view?.key === key && view.hostType === 'project' && view.slot === slot && view.visible !== false
    )
    if (view?.view?.type !== 'remote_component' || view.view.protocolVersion !== 1) reject()
    return view
  }
  async function session(service, id) {
    const entry = store(service).get(id)
    if (!entry) reject()
    entry.current()
    const view = await manifest(entry, entry.manifest.key, entry.manifest.slot === 'project.content')
    if (store(service).get(id) !== entry) reject()
    return {
      ...entry,
      manifest: view,
      request: async (path, options) => {
        if (store(service).get(id) !== entry) reject()
        const value = await entry.request(
          path,
          view.slot === 'project.content' ? { ...options, viewProjectId: entry.projectId } : options
        )
        if (store(service).get(id) !== entry) reject()
        return value
      }
    }
  }
  const queryString = (query) => {
    const value = parse(
      z
        .object({
          page: z.number().int().positive().optional(),
          pageSize: z.number().int().positive().max(1000).optional(),
          cursor: z.string().optional(),
          search: z.string().optional(),
          sortBy: z.string().optional(),
          sortDirection: z.string().optional(),
          selectionId: z.string().optional(),
          parameters: z.record(z.unknown()).optional(),
          filters: z.array(z.unknown()).max(100).optional()
        })
        .strict()
        .optional(),
      query
    )
    const search = new URLSearchParams()
    for (const [key, item] of Object.entries(value || {}))
      if (item !== undefined) search.set(key, typeof item === 'object' ? JSON.stringify(item) : String(item))
    if (search.toString().length > 24000) reject()
    return search
  }
  return {
    async projectContentViews(input) {
      return contentViews(context(this, input), reject)
    },
    async projectContentCommand({ sessionId, commandKey, payload } = {}) {
      const entry = await session(this, sessionId)
      const result = await contentCommand(entry, commandKey, payload, this.config.webUrl, reject, parse)
      entry.current()
      if (!store(this).has(sessionId)) reject()
      return result
    },
    async projectViewManifest(input) {
      const { viewKey, ...inputScope } = parse(scope.extend({ viewKey: z.string() }), input)
      return manifest(context(this, inputScope), viewKey)
    },
    async openProjectView(input) {
      const { viewKey, content, ...inputScope } = parse(
        scope.extend({ viewKey: z.string(), content: z.boolean().optional() }),
        input
      )
      const ctx = context(this, inputScope)
      const view = await manifest(ctx, viewKey, content)
      const entries = store(this)
      for (const [id, entry] of entries)
        if (entry.generation !== this.generation) {
          entry.revoke()
          entries.delete(id)
        }
      if (entries.size >= 16) reject()
      const base = `/api/view-hosts/project/${ctx.projectId}/views/${enc(viewKey)}`
      const html = await ctx.request(`${base}/remote-component/entry`, { responseType: 'text' })
      if (typeof html !== 'string' || html.length > 15 * 1024 * 1024) reject()
      const sessionId = randomUUID()
      const valid = () => {
        try {
          ctx.current()
          return entries.has(sessionId)
        } catch {
          return false
        }
      }
      const collaboration =
        content &&
        view.workbench?.openMode === 'on-demand' &&
        view.actions?.some((action) => action.key === 'document.session')
      const entry = await createEntry(html, valid, {
        filePreviews: !content && viewKey === 'platform.workspace-files__files',
        collaborationApi: collaboration ? this.config.apiUrl : undefined
      })
      try {
        ctx.current()
      } catch (error) {
        entry.revoke()
        throw error
      }
      entries.set(sessionId, { ...ctx, ...entry, base, manifest: view })
      return { sessionId, entryUrl: entry.url, manifest: view }
    },
    closeProjectView(id) {
      store(this).get(id)?.revoke()
      store(this).delete(id)
      return { closed: true }
    },
    async projectViewRequest(input) {
      const value = parse(
        z
          .object({
            sessionId: z.string().uuid(),
            operation: z.enum(['data', 'options', 'action', 'file', 'access']),
            query: z.unknown().optional(),
            parameterKey: z.string().optional(),
            actionKey: z.string().optional(),
            targetId: z.string().optional(),
            input: z.unknown().optional(),
            parameters: z.unknown().optional(),
            file: z
              .object({ name: z.string().min(1).max(255), type: z.string().max(255), data: z.string().max(34952536) })
              .optional()
          })
          .strict(),
        input
      )
      const entry = await session(this, value.sessionId)
      if (value.operation === 'access') {
        const file = await contentFile(entry, value.input, reject, parse)
        entry.current()
        if (!store(this).has(value.sessionId)) reject()
        return file
      }
      if (value.operation === 'data') return entry.request(`${entry.base}/data?${queryString(value.query)}`)
      if (value.operation === 'options') {
        if (!entry.manifest.parameters?.some((p) => p.key === value.parameterKey && p.optionSource)) reject()
        return entry.request(`${entry.base}/parameters/${enc(value.parameterKey)}/options?${queryString(value.query)}`)
      }
      const actions = [...(entry.manifest.actions || []), ...(entry.manifest.view.actions || [])]
      if (
        !actions.some(
          (action) =>
            action.key === value.actionKey &&
            (action.transport || 'json') === (value.operation === 'file' ? 'file' : 'json')
        )
      )
        reject()
      const path = `${entry.base}/actions/${enc(value.actionKey)}`
      if (value.operation === 'file') {
        if (!value.file || !/^[a-zA-Z0-9+/]*={0,2}$/.test(value.file.data)) reject()
        const bytes = Buffer.from(value.file.data, 'base64')
        if (bytes.length > 25 * 1024 * 1024) reject()
        const body = new FormData()
        body.append('file', new Blob([bytes], { type: value.file.type }), value.file.name)
        if (value.targetId) body.append('targetId', value.targetId)
        for (const key of ['input', 'parameters'])
          if (value[key] !== undefined) body.append(key, JSON.stringify(value[key]))
        return entry.request(`${path}/file`, { method: 'POST', body, retry: false })
      }
      return entry.request(path, {
        method: 'POST',
        retry: false,
        body: { targetId: value.targetId, input: value.input, parameters: value.parameters }
      })
    },
    async projectViewCommand({ sessionId, commandKey, payload } = {}) {
      const entry = await session(this, sessionId)
      if (
        entry.manifest.slot === 'project.content' ||
        commandKey !== 'workbench.navigation.open' ||
        !entry.manifest.clientCommands?.some((c) => c.key === commandKey)
      )
        reject()
      const target = parse(navigation, payload)
      if (target.projectId && target.projectId !== entry.projectId) reject()
      if (target.target === 'assistant.conversation' || target.target === 'assistant.execution') {
        const conversation = await this.projectConversation({
          projectId: entry.projectId,
          organizationId: entry.organizationId,
          conversationId: target.conversationId
        })
        entry.current()
        if (
          (target.threadId && target.threadId !== conversation.threadId) ||
          (target.xpertId && target.xpertId !== conversation.xpertId)
        )
          reject()
        return {
          target: 'conversation',
          conversationId: conversation.id,
          ...(target.executionId ? { executionId: target.executionId } : {})
        }
      }
      if (target.target === 'project.application') {
        const url = platformCommandUrl(this.config.webUrl, { ...target, organizationId: entry.organizationId })
        if (!url) reject()
        return { target: 'external', url }
      }
      if (target.target === 'assistant.project' && target.xpertId) {
        // Resolve the Assistant entry through the same host authorization used by
        // top-level Workbench navigation. Project Views do not host Assistant-only
        // Views, so hand the resolved destination back to App.openWorkbench.
        const resolved = await this.resolveWorkbenchEntry({
          target: 'workbench.view',
          assistantId: target.xpertId,
          organizationId: entry.organizationId,
          projectId: target.projectId,
          viewKey: target.viewKey,
          selectionId: target.selectionId,
          parameters: target.parameters
        })
        if (store(this).get(sessionId)?.generation !== this.generation) reject()
        return {
          target: 'workbench',
          navigation: {
            target: 'workbench.view',
            assistantId: resolved.assistantId,
            organizationId: resolved.organizationId,
            projectId: resolved.projectId,
            viewKey: resolved.viewKey,
            selectionId: resolved.selectionId,
            parameters: resolved.parameters
          }
        }
      }
      const destination =
        target.target === 'project.pipelines'
          ? { viewKey: 'platform.project-tasks__timeline', parameters: { initialTab: 'pipeline' } }
          : { viewKey: target.viewKey, selectionId: target.selectionId, parameters: target.parameters }
      await manifest(entry, destination.viewKey)
      if (store(this).get(sessionId)?.generation !== this.generation) reject()
      return { target: 'view', ...destination }
    }
  }
}
module.exports = { createProjectViewMethods }
