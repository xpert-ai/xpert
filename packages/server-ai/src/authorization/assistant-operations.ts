export const AssistantOperations = {
    Read: 'assistant.read',
    Chat: 'assistant.chat',
    CreateConversation: 'conversation.create',
    ManageOwnConversation: 'conversation.manageOwn',
    SetModelPreference: 'assistant.model.preference'
} as const

// Internal operations never grant HTTP access, even on a route with CHAT_VIEW.
export const AssistantRuntimeOperations = {
    ReadEnvironment: 'assistant.environment.read',
    ReadWorkspace: 'assistant.workspace.read',
    RunInWorkspace: 'assistant.workspace.run',
    CopySideChat: 'conversation.sideChat.copy',
    ManageSideChat: 'conversation.sideChat.manage'
} as const
