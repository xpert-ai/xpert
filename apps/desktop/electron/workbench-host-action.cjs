const { z } = require('zod/v3')
const { writeFile } = require('node:fs/promises')

const envelope = z.union([
  z.object({ clipboard: z.string().max(16384) }).strict(),
  z.object({ input: z.record(z.string(), z.unknown()) }).strict()
])
// Only a trusted provider's signed-in response may request these effects. Never echo the
// provider envelope, clipboard value, downloaded bytes or a local path to a view.
const effect = z.discriminatedUnion('effect', [
  z.object({ effect: z.literal('result'), value: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ effect: z.literal('clipboard'), text: z.string().min(1).max(16384) }).strict(),
  z.object({ effect: z.literal('open'), url: z.string().min(1) }).strict(),
  z
    .object({
      effect: z.literal('download'),
      filename: z.string().regex(/^[\w-]{1,160}\.yaml$/),
      content: z.string().min(1)
    })
    .strict()
])

async function runHostAction(service, base, projectId, payload, active, system = () => require('electron')) {
  const parsed = envelope.safeParse(payload)
  if (!parsed.success || !active()) return { success: false, code: 'invalid' }
  try {
    if ('clipboard' in parsed.data) {
      system().clipboard.writeText(parsed.data.clipboard)
      return { saved: true }
    }
    const result = await service.request(base + '/actions/hostAction', {
      scope: 'organization',
      method: 'POST',
      body: { input: parsed.data.input },
      retry: false,
      ...(projectId ? { viewProjectId: projectId } : {})
    })
    if (!active()) return { success: false, code: 'stale_context' }
    if (!result.success) return { success: false, code: result.failure?.code ?? 'failed' }
    const item = effect.parse(result.data)
    switch (item.effect) {
      case 'result':
        return item.value
      case 'clipboard':
        system().clipboard.writeText(item.text)
        break
      case 'open': {
        const baseUrl = new URL(service.config.webUrl)
        const url = new URL(item.url, baseUrl.origin)
        if (
          !['https:', 'http:'].includes(url.protocol) ||
          url.username ||
          url.password ||
          (url.origin !== baseUrl.origin && url.origin !== 'https://docs.xpertai.cn')
        )
          return { success: false, code: 'forbidden' }
        await system().shell.openExternal(url.href)
        break
      }
      case 'download': {
        const { canceled, filePath } = await system().dialog.showSaveDialog({
          defaultPath: item.filename,
          filters: [{ name: 'YAML', extensions: ['yaml', 'yml'] }]
        })
        if (canceled || !filePath || !active()) return { canceled: true }
        await writeFile(filePath, item.content, { mode: 0o600 })
        break
      }
    }
    return { saved: true }
  } catch {
    return { success: false, code: 'failed' }
  }
}
module.exports = { runHostAction }
