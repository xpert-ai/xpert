// Only project.content manifests participate in library navigation. File grants
// are consumed by the authenticated host, never by a plugin-supplied URL.
const { z } = require('zod/v3')
const slot = 'project.content'
const commands = new Set([
  'workbench.content.resolve',
  'workbench.content.status',
  'workbench.content.link',
  'workbench.content.copyLink',
  'workbench.content.close',
  'workbench.navigation.open',
  'workbench.browser.open',
  'workbench.clipboard.write'
])
const key = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !['.', '..'].includes(value) && !/[/?#\\]/.test(value))
const resource = z
  .object({
    resourceId: z.string().uuid(),
    providerKey: z.string().min(1).max(200).optional(),
    editorKey: z.string().min(1).max(200).optional(),
    blockId: z.string().max(160).optional()
  })
  .strict()
const scalar = z.union([z.string().max(4000), z.number().finite(), z.boolean(), z.null()])
const location = z.object({
  viewKey: key,
  selectionId: z.string().min(1).max(256).optional(),
  parameters: z
    .record(z.union([scalar, z.array(scalar).max(100)]))
    .refine((v) => JSON.stringify(v).length <= 12000)
    .optional()
})

async function contentViews(ctx, reject) {
  const list = await ctx.request(`/api/view-hosts/project/${ctx.projectId}/slots/${slot}/views`)
  if (!Array.isArray(list)) reject()
  return list
    .filter(
      (view) =>
        view?.hostType === 'project' &&
        view.slot === slot &&
        view.visible !== false &&
        key.safeParse(view.key).success &&
        view.view?.type === 'remote_component' &&
        view.view.protocolVersion === 1 &&
        (!view.clientCommands ||
          (Array.isArray(view.clientCommands) && view.clientCommands.every((c) => !c.required || commands.has(c.key))))
    )
    .map((view) => ({ ...view, clientCommands: view.clientCommands?.filter((c) => commands.has(c.key)) }))
}

async function contentCommand(entry, command, payload, webUrl, reject, parse) {
  if (entry.manifest.slot !== slot || !entry.manifest.clientCommands?.some((c) => c.key === command)) reject()
  if (command === 'workbench.navigation.open') {
    const target = parse(location.extend({ target: z.literal('workbench.view') }).strict(), payload)
    if (!(await contentViews(entry, reject)).some((view) => view.key === target.viewKey)) reject()
    return { kind: 'navigate', location: target }
  }
  if (command === 'workbench.clipboard.write') {
    return { kind: 'copy', text: parse(z.object({ text: z.string().max(100000) }), payload).text }
  }
  if (command === 'workbench.browser.open') {
    const url = new URL(parse(z.object({ url: z.string().url().max(8192) }), payload).url)
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) reject()
    return { kind: 'external', url: url.href }
  }
  if (!['workbench.content.resolve', 'workbench.content.link', 'workbench.content.copyLink'].includes(command)) reject()
  const { blockId, ...source } = parse(resource, payload)
  const resolved = parse(
    location,
    await entry.request(`/api/xpert-project/${entry.projectId}/content-files/resolve`, {
      method: 'POST',
      body: source,
      retry: false
    })
  )
  const navigation = {
    target: 'workbench.view',
    viewKey: resolved.viewKey,
    selectionId: resolved.selectionId ?? source.resourceId,
    parameters: { ...resolved.parameters, ...(blockId ? { blockId } : {}) }
  }
  if (command === 'workbench.content.resolve') return { kind: 'resolved', navigation }
  const url = new URL(`/project/${entry.projectId}/library`, webUrl)
  url.search = new URLSearchParams({
    organizationId: entry.organizationId,
    view: navigation.viewKey,
    viewSelection: navigation.selectionId,
    contentResource: source.resourceId,
    viewParameters: JSON.stringify(navigation.parameters)
  }).toString()
  return { kind: command === 'workbench.content.copyLink' ? 'copyLink' : 'link', url: url.href }
}

const accessRoot = '/api/ai/workspace-files/view-sessions'
const limit = 25 * 1024 * 1024
async function contentFile(entry, input, reject, parse) {
  const body = parse(
    z
      .object({
        fileKey: z.string().min(1).max(4000),
        purpose: z.enum(['preview', 'download']),
        targetId: z.string().max(256).optional()
      })
      .strict(),
    input
  )
  if (entry.manifest.slot !== slot || !entry.manifest.fileAccess?.purposes?.includes(body.purpose)) reject()
  const projectId = entry.projectId
  const session = await entry.request(accessRoot, {
    method: 'POST',
    retry: false,
    body: { hostType: 'project', hostId: projectId, viewKey: entry.manifest.key, runtimeScope: { projectId } }
  })
  const id = parse(z.string().uuid(), session?.sessionId)
  const base = `${accessRoot}/${id}`
  try {
    const grant = await entry.request(`${base}/grants`, {
      method: 'POST',
      retry: false,
      body
    })
    const path = /^\/api\/workspace-files\/content\/([\da-f-]{36})\/([\da-f-]{36})\/([^/?#]+)$/i.exec(grant?.url)
    if (!path || path[1] !== id || grant.size > limit) reject()
    const name = decodeURIComponent(path[3])
    if (!name || name === '.' || name === '..' || /[/\\\u0000-\u001f\u007f]/.test(name)) reject()
    const response = await entry.request(`${base}/grants/${path[2]}/content/${encodeURIComponent(name)}`, {
      responseType: 'response',
      accept: '*/*',
      timeout: 120000
    })
    if (!response.body || Number(response.headers.get('content-length')) > limit) reject()
    const chunks = []
    let size = 0
    for await (const chunk of response.body) {
      size += chunk.byteLength
      if (size > limit) reject()
      chunks.push(chunk)
    }
    const mimeType = parse(z.string().regex(/^[\w.+-]+\/[\w.+-]+$/), grant.mimeType?.split(';')[0].trim())
    return {
      fileName: grant.fileName,
      mimeType,
      size,
      url: `data:${mimeType};base64,${Buffer.concat(chunks).toString('base64')}`
    }
  } finally {
    await entry.request(base, { method: 'DELETE', retry: false }).catch(() => undefined)
  }
}
module.exports = { contentViews, contentCommand, contentFile }
