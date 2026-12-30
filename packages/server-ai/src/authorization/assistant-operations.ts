/**
 * Resource-level capabilities exposed by an Assistant.
 *
 * Keep each action focused on one authorization concept so policies can grant
 * read, conversation, and preference capabilities independently.
 */
export const AssistantOperations = {
    /** Read the published Assistant and its non-sensitive read models. */
    Read: 'assistant.read',
    /** Read the projects explicitly bound to the Assistant, without project membership or write access. */
    ReadProjectDirectory: 'assistant.project.directory.read',
    /** Read only owner-approved conversation projections for the project in a display grant. */
    ReadProjectHistory: 'assistant.project.history.read',
    /** Submit a message to the published Assistant runtime. */
    Chat: 'assistant.chat',
    /** Create a conversation owned by the current user under the Assistant. */
    CreateConversation: 'conversation.create',
    /** Manage only conversations owned by the current user. */
    ManageOwnConversation: 'conversation.manageOwn',
    /** Persist the current user's model preference for this Assistant. */
    SetModelPreference: 'assistant.model.preference'
} as const

/**
 * Internal runtime capabilities used after an Assistant session is established.
 * These actions never grant HTTP access, even on a route with CHAT_VIEW.
 */
export const AssistantRuntimeOperations = {
    /** Read the Assistant's execution environment through a server-resolved dependency. */
    ReadEnvironment: 'assistant.environment.read',
    /** Read the Assistant's workspace through a server-resolved dependency. */
    ReadWorkspace: 'assistant.workspace.read',
    /** Execute an operation in the Assistant's workspace through a server-resolved dependency. */
    RunInWorkspace: 'assistant.workspace.run',
    /** Copy a side conversation after its owning conversation has been validated. */
    CopySideChat: 'conversation.sideChat.copy',
    /** Manage a side conversation after its owning conversation has been validated. */
    ManageSideChat: 'conversation.sideChat.manage'
} as const
