import { ResourceCardActionsController } from './resource-card-actions/actions.controller'
import { METHOD_METADATA } from '@nestjs/common/constants'
import { Reflector } from '@nestjs/core'
import { AIPermissionsEnum, SecretTokenBindingType } from '@xpert-ai/contracts'
import { PERMISSIONS_METADATA } from '@xpert-ai/server-common'
import { ALLOWED_CLIENT_SECRET_BINDINGS_METADATA } from '../../../server/src/shared/decorators/allowed-client-secret-bindings.decorator'
import { RESOURCE_ACTION_METADATA } from '../../../server/src/authorization/model'
import { ViewExtensionController } from '../../../server/src/view-extension/view-extension.controller'
import { AssistantsController } from './assistant.controller'
import { ConversationsController } from './conversation.controller'
import { AgentTranscriptController } from './agent-transcript/agent-transcript.controller'
import { ThreadsController } from './thread.controller'
import { ConversationSidebarController } from './conversation-sidebar/sidebar.controller'
import { ThreadRecoveryController } from './thread-recovery/thread-recovery.controller'
import { ConnectorRuntimeController } from './connector-runtime.controller'
import { McpAppsRuntimeController } from './mcp-apps-runtime.controller'
import { MessageWidgetActionsController } from './widgets/message-widget-actions.controller'
import { SandboxRuntimeController } from './sandbox-runtime.controller'
import { AssistantWorkspaceFilesController } from './assistant-workspace-files.controller'

const reflector = new Reflector()
const expectedActions: Record<string, string> = {
    runStream: 'assistant.chat',
    createThread: 'conversation.create',
    copyThread: 'conversation.create',
    createConversation: 'conversation.create',
    updateConversation: 'conversation.manageOwn',
    patchThread: 'conversation.manageOwn',
    deleteThread: 'conversation.manageOwn',
    setModelPreference: 'assistant.model.preference',
    getSlotViews: 'view.slot.list',
    getSlotViewDiscovery: 'view.slot.list',
    getViewManifest: 'view.manifest.read',
    getRemoteComponentEntry: 'view.entry.read',
    getViewData: 'view.data.read',
    getViewParameterOptions: 'view.parameterOptions.read',
    getLocalDraftBinding: 'view.localDraftBinding.read',
    executeAction: 'view.action.execute',
    executeFileAction: 'view.fileAction.execute'
}

// This list records the approved public surface, including View routes and private side chats.
// A CHAT_VIEW annotation alone must never grow this audience.
describe('public routes preserve the explicitly approved audience', () => {
    it.each([
        {
            controller: AssistantsController,
            methods: ['getOne', 'getRuntimeCapabilities', 'getModels', 'setModelPreference']
        },
        {
            controller: ConversationsController,
            methods: [
                'createConversation',
                'searchConversations',
                'getConversation',
                'updateConversation',
                'listConversationThreads',
                'listMessages',
                'searchMessages'
            ]
        },
        {
            controller: ThreadsController,
            methods: [
                'createThread',
                'copyThread',
                'patchThread',
                'deleteThread',
                'searchThreads',
                'getThread',
                'streamThreadActivity',
                'runStream',
                'joinRunStream',
                'getThreadRunStatus',
                'getThreadRun',
                'getThreadContextUsage'
            ]
        },
        { controller: ConversationSidebarController, methods: ['list'] },
        { controller: AgentTranscriptController, methods: ['listAgentRuns', 'readAgentTranscript'] },
        { controller: ThreadRecoveryController, methods: ['controlView'] },
        {
            controller: ViewExtensionController,
            methods: [
                'getSlotViews',
                'getSlotViewDiscovery',
                'getViewData',
                'getLocalDraftBinding',
                'getViewManifest',
                'getRemoteComponentEntry',
                'getViewParameterOptions',
                'executeAction',
                'executeFileAction'
            ]
        },
        { controller: ConnectorRuntimeController, methods: [] },
        { controller: McpAppsRuntimeController, methods: [] },
        { controller: MessageWidgetActionsController, methods: [] },
        { controller: ResourceCardActionsController, methods: [] },
        { controller: SandboxRuntimeController, methods: [] },
        { controller: AssistantWorkspaceFilesController, methods: [] }
    ])('$controller.name exposes exactly its approved public methods', ({ controller, methods }) => {
        const admitted = new Set<string>()
        let prototype = controller.prototype
        while (prototype && prototype !== Object.prototype) {
            for (const name of Object.getOwnPropertyNames(prototype)) {
                const handler = Object.getOwnPropertyDescriptor(prototype, name)?.value
                if (typeof handler !== 'function' || Reflect.getMetadata(METHOD_METADATA, handler) === undefined)
                    continue
                const bindings = reflector.getAllAndOverride<SecretTokenBindingType[]>(
                    ALLOWED_CLIENT_SECRET_BINDINGS_METADATA,
                    [handler, controller]
                )
                if (!bindings?.includes(SecretTokenBindingType.PUBLIC)) continue
                admitted.add(name)
                expect(reflector.get(RESOURCE_ACTION_METADATA, handler)).toBe(expectedActions[name] ?? 'assistant.read')
                expect(bindings).toContain(SecretTokenBindingType.ENTERPRISE_XPERT)
                expect(reflector.getAllAndOverride(PERMISSIONS_METADATA, [handler, controller])).toEqual([
                    AIPermissionsEnum.CHAT_VIEW
                ])
            }
            prototype = Object.getPrototypeOf(prototype)
        }
        expect([...admitted].sort()).toEqual([...methods].sort())
    })
})
