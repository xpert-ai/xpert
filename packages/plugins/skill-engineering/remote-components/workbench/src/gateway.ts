import { request } from '@xpert-ai/plugin-sdk/remote-component'
import { managedSkillReadSchema } from '@xpert-ai/contracts'
import { z } from 'zod/v3'
import { stateSchema, type Screen } from './contracts'
import type { WorkbenchNavigationOpenPayload } from '@xpert-ai/contracts'
import { debug, gatewayErrors } from './debug'
async function open(payload: WorkbenchNavigationOpenPayload) {
  const result = z.object({ success: z.boolean() }).parse(
    await request('invokeClientCommand', {
      commandKey: 'workbench.navigation.open',
      payload
    })
  )
  if (!result.success) throw new Error(gatewayErrors.navigation)
}
export const gateway = {
  async read(query: { screen: Screen; selectionId?: string; search: string; page: number; pageSize: number }) {
    debug('requestStarted', { screen: query.screen, page: query.page })
    return z.object({ item: stateSchema }).parse(
      await request('requestData', {
        query: {
          selectionId: query.selectionId,
          page: query.page,
          pageSize: query.pageSize,
          parameters: { screen: query.screen, search: query.search }
        }
      })
    ).item
  },
  async navigate(viewKey: string, screen: Screen, selectionId?: string, page = 1, search = '') {
    await open({ target: 'workbench.view', viewKey, selectionId, parameters: { screen, page, search } })
  },
  evolution(changeId: string) {
    return open({ target: 'agent-evolution.change', changeId, targetId: 'skills.package', preserveView: true })
  },
  pipeline(projectId: string) {
    return open({ target: 'project.pipelines', projectId })
  },
  async reads() {
    return z
      .object({ item: z.object({ items: z.array(managedSkillReadSchema) }) })
      .parse(await request('requestData', { query: { parameters: { screen: 'reads' } } })).item.items
  },
  async verificationExecutions(requestId: string) {
    return z
      .object({
        item: z.object({ items: z.array(z.object({ executionId: z.string().uuid(), createdAt: z.string() })) })
      })
      .parse(
        await request('requestData', {
          query: { selectionId: requestId, parameters: { screen: 'verification-executions' } }
        })
      ).item.items
  },
  async act(actionKey: 'feedback' | 'triage' | 'choice' | 'verify' | 'register' | 'freeze-evaluation', input: object) {
    debug('actionStarted', { action: actionKey })
    const receipt = z
      .object({ success: z.boolean() })
      .parse(await request('executeAction', { actionKey, input, parameters: { pageKey: 'workbench' } }))
    if (!receipt.success) throw new Error(gatewayErrors.action)
  }
}
