import { ConflictException, Injectable } from '@nestjs/common'
import {
    AGENT_WORKBENCH_SLOT,
    type XpertExtensionViewManifest,
    type XpertResolvedViewHostContext,
    type XpertViewActionRequest,
    type XpertViewActionResult,
    type XpertViewQuery
} from '@xpert-ai/contracts'
import { ViewExtensionProvider, type IXpertViewExtensionProvider } from '@xpert-ai/plugin-sdk'
import { builtinIconDefinition } from '../../shared/icons/builtin-icons'
import { builtinRemoteEntry } from '../../view-extension/builtin-remote-entry'
import { OutboxManagement, supportsOutbox } from '../agent-outbox/outbox-management'
import { OUTBOX_FEATURE, outboxActions } from '../agent-outbox/rules.schema'
import { notificationError } from '../notification.errors'

const provider = 'platform.agent-outbox'
const title = { en_US: 'Agent Outbox', zh_Hans: 'Agent 发件箱' }
const icon = builtinIconDefinition('outbox')
const labels = {
    save: ['Save draft', '保存草稿'],
    preview: ['Preview', '预览'],
    publish: ['Publish', '发布'],
    disable: ['Disable', '停用'],
    archive: ['Archive', '归档'],
    test: ['Test on myself', '仅发给自己测试'],
    retry: ['Retry', '重新尝试']
}

@Injectable()
@ViewExtensionProvider(provider)
export class AgentOutboxViewProvider implements IXpertViewExtensionProvider {
    constructor(private readonly management: OutboxManagement) {}
    supports(context: XpertResolvedViewHostContext) {
        return supportsOutbox(context)
    }
    getViewManifests(context: XpertResolvedViewHostContext, slot: string): XpertExtensionViewManifest[] {
        if (!this.supports(context) || slot !== AGENT_WORKBENCH_SLOT) return []
        return [
            {
                key: 'outbox',
                title,
                icon,
                hostType: 'agent',
                slot,
                order: 51,
                source: { provider },
                refreshable: true,
                activation: { requiredFeatures: [OUTBOX_FEATURE] },
                workbench: { openMode: 'on-demand', menu: { enabled: true, order: 51, icon } },
                view: {
                    type: 'remote_component',
                    runtime: 'react',
                    protocolVersion: 1,
                    component: { isolation: 'iframe', entry: 'agent-outbox' },
                    dataSource: { mode: 'platform' }
                },
                dataSource: {
                    mode: 'platform',
                    cache: { enabled: false },
                    querySchema: {
                        supportsParameters: true,
                        supportsCursor: true,
                        supportsSearch: true,
                        supportsSelection: true
                    }
                },
                actions: outboxActions.map((key) => ({
                    key,
                    label: { en_US: labels[key][0], zh_Hans: labels[key][1] },
                    actionType: 'invoke',
                    placement: 'row'
                }))
            }
        ]
    }
    getRemoteComponentEntry() {
        return builtinRemoteEntry(__dirname, 'agent-outbox', 'Agent Outbox')
    }
    getViewData(context: XpertResolvedViewHostContext, _key: string, query: XpertViewQuery) {
        return this.management.query(context, {
            ...query.parameters,
            ...(query.selectionId ? { id: query.selectionId } : {}),
            ...(query.cursor ? { cursor: query.cursor } : {}),
            ...(query.search ? { search: query.search } : {})
        })
    }
    async executeViewAction(
        context: XpertResolvedViewHostContext,
        _key: string,
        key: string,
        request: XpertViewActionRequest
    ): Promise<XpertViewActionResult> {
        const action = outboxActions.find((a) => a === key)
        if (!action) throw notificationError('unavailable')
        try {
            const data = await this.management.action(context, action, request.input)
            return { success: true, data, refresh: false }
        } catch (error) {
            // The remote host intentionally hides HTTP error details. Only forward known business failures.
            if (!(error instanceof ConflictException) || action === 'retry' || action === 'test') throw error
            return { success: false, failure: { kind: 'business', code: 'outbox_version_conflict' } }
        }
    }
}
