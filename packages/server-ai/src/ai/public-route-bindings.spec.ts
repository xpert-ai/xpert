import { METHOD_METADATA } from '@nestjs/common/constants'
import { Reflector } from '@nestjs/core'
import { AIPermissionsEnum, SecretTokenBindingType } from '@xpert-ai/contracts'
import { PERMISSIONS_METADATA } from '@xpert-ai/server-common'
import { ALLOWED_CLIENT_SECRET_BINDINGS_METADATA } from '../../../server/src/shared/decorators/allowed-client-secret-bindings.decorator'
import { ViewExtensionController } from '../../../server/src/view-extension/view-extension.controller'
import { AssistantsController } from './assistant.controller'
import { ConversationsController } from './conversation.controller'
import { ThreadsController } from './thread.controller'
import { ConversationSidebarController } from './conversation-sidebar/sidebar.controller'
import { ThreadRecoveryController } from './thread-recovery/thread-recovery.controller'
import { SandboxRuntimeController } from './sandbox-runtime.controller'
import { AssistantWorkspaceFilesController } from './assistant-workspace-files.controller'

const reflector = new Reflector()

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
        { controller: ThreadRecoveryController, methods: ['controlView'] },
        {
            controller: ViewExtensionController,
            methods: [
                'getSlotViews',
                'getViewData',
                'getLocalDraftBinding',
                'getViewManifest',
                'getRemoteComponentEntry',
                'getViewParameterOptions',
                'executeAction',
                'executeFileAction'
            ]
        },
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
                if (!bindings?.includes(SecretTokenBindingType.PUBLIC_XPERT)) continue
                admitted.add(name)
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
