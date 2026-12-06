import { WORKBENCH_NAVIGATION_OPEN_COMMAND } from '@xpert-ai/contracts'
import { ViewClientCommandRegistry } from '../../@shared/view-extension/view-client-command-registry.service'
import {
  registerWorkbenchNavigationOpenCommand,
  WORKBENCH_ASSISTANT_CONVERSATION_TARGET,
  WORKBENCH_ASSISTANT_EXECUTION_TARGET,
  WORKBENCH_ASSISTANT_PROJECT_TARGET,
  WORKBENCH_EXTENSION_VIEW_TARGET,
  WORKBENCH_KNOWLEDGEBASE_DOCUMENTS_TARGET
} from './workbench-navigation-open-client-command'

const context = {
  hostType: 'agent',
  hostId: 'assistant-1',
  viewKey: 'knowledge-workbench',
  manifest: {
    key: 'knowledge-workbench'
  }
} as any

describe('registerWorkbenchNavigationOpenCommand', () => {
  it('opens only known Project routes and rejects path injection or cancelled navigation', async () => {
    const registry = new ViewClientCommandRegistry()
    const navigate = jest.fn(async () => true)
    registerWorkbenchNavigationOpenCommand(registry, { navigate })
    for (const destination of ['application', 'pipelines']) {
      expect(
        await registry.execute(
          WORKBENCH_NAVIGATION_OPEN_COMMAND,
          { target: `project.${destination}`, projectId: 'project-1', url: 'https://unrelated.example' },
          context
        )
      ).toMatchObject({ success: true })
      expect(navigate).toHaveBeenLastCalledWith(['/project', 'project-1', destination])
      navigate.mockClear()
      expect(
        await registry.execute(
          WORKBENCH_NAVIGATION_OPEN_COMMAND,
          { target: `project.${destination}`, projectId: '../settings' },
          context
        )
      ).toMatchObject({ success: false })
      expect(navigate).not.toHaveBeenCalled()
    }
    navigate.mockResolvedValueOnce(false)
    expect(
      await registry.execute(
        WORKBENCH_NAVIGATION_OPEN_COMMAND,
        { target: 'project.application', projectId: 'project-1' },
        context
      )
    ).toMatchObject({ success: false, code: 'navigation_cancelled' })
  })
  it('forwards a node identity only to the governed Project application route', async () => {
    const registry = new ViewClientCommandRegistry(),
      navigate = jest.fn(async () => true)
    registerWorkbenchNavigationOpenCommand(registry, { navigate })
    const pipelineNodeId = '45123b96-3d55-4321-91d3-9123acb31380'
    expect(
      await registry.execute(
        WORKBENCH_NAVIGATION_OPEN_COMMAND,
        { target: 'project.application', projectId: 'project', pipelineNodeId },
        context
      )
    ).toMatchObject({ success: true })
    expect(navigate).toHaveBeenLastCalledWith(['/project', 'project', 'application'], {
      queryParams: { pipelineNodeId }
    })
    for (const input of [
      { target: 'project.pipelines', pipelineNodeId: '../other' },
      { target: 'project.application', pipelineNodeId: '../other' }
    ])
      expect(
        await registry.execute(WORKBENCH_NAVIGATION_OPEN_COMMAND, { projectId: 'project', ...input }, context)
      ).toMatchObject({ success: false })
  })
  it('preserves an exact message anchor and the originating view while retaining old requests', async () => {
    const registry = new ViewClientCommandRegistry()
    const openAssistantConversation = jest.fn(async (request) => request)
    registerWorkbenchNavigationOpenCommand(registry, { openAssistantConversation })
    const request = { conversationId: 'conversation', threadId: 'side', messageId: 'message', preserveView: true }
    await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      { target: WORKBENCH_ASSISTANT_CONVERSATION_TARGET, ...request },
      context
    )
    expect(openAssistantConversation).toHaveBeenCalledWith(request)
    await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      { target: WORKBENCH_ASSISTANT_CONVERSATION_TARGET, conversationId: 'legacy' },
      context
    )
    expect(openAssistantConversation).toHaveBeenLastCalledWith({ conversationId: 'legacy' })
  })
  it('forwards validated originating View state with conversation navigation', async () => {
    const registry = new ViewClientCommandRegistry()
    const openAssistantConversation = jest.fn(async () => true)
    registerWorkbenchNavigationOpenCommand(registry, { openAssistantConversation })
    const request = { conversationId: 'conversation', preserveView: true }
    await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: WORKBENCH_ASSISTANT_CONVERSATION_TARGET,
        ...request,
        viewKey: 'platform.project-list__list',
        parameters: { directoryPage: 2, expandedProjectIds: 'project-a,project-b', untrusted: { nested: true } }
      },
      context
    )
    expect(openAssistantConversation).toHaveBeenCalledWith(request, {
      viewKey: 'platform.project-list__list',
      parameters: { directoryPage: 2, expandedProjectIds: 'project-a,project-b' }
    })
  })
  it('opens the exact evolution request and rejects invalid identifiers', async () => {
    const registry = new ViewClientCommandRegistry()
    const navigate = jest.fn(async () => true)
    registerWorkbenchNavigationOpenCommand(registry, { navigate })
    expect(
      await registry.execute(
        WORKBENCH_NAVIGATION_OPEN_COMMAND,
        { target: 'agent-evolution.change', changeId: 'EVO-auto' },
        context
      )
    ).toEqual({ success: true })
    expect(navigate).toHaveBeenCalledWith(['/agent-evolution', 'evaluation'], { queryParams: { changeId: 'EVO-auto' } })
    expect(
      await registry.execute(
        WORKBENCH_NAVIGATION_OPEN_COMMAND,
        { target: 'agent-evolution.change', changeId: '../settings' },
        context
      )
    ).toMatchObject({ success: false })
    expect(navigate).toHaveBeenCalledTimes(1)
  })

  it('opens rule details through host navigation and rejects path injection', async () => {
    const registry = new ViewClientCommandRegistry()
    const navigate = jest.fn(async () => true)
    registerWorkbenchNavigationOpenCommand(registry, { navigate })
    expect(
      await registry.execute(
        WORKBENCH_NAVIGATION_OPEN_COMMAND,
        { target: 'agent-evolution.target', targetId: 'bom.feature_binding' },
        context
      )
    ).toEqual({ success: true })
    expect(navigate).toHaveBeenCalledWith(['/agent-evolution', 'targets', 'bom.feature_binding'])
    expect(
      await registry.execute(
        WORKBENCH_NAVIGATION_OPEN_COMMAND,
        { target: 'agent-evolution.target', targetId: '../settings' },
        context
      )
    ).toMatchObject({ success: false })
    expect(navigate).toHaveBeenCalledTimes(1)
  })
  it('navigates to the knowledgebase documents page', async () => {
    const registry = new ViewClientCommandRegistry()
    const navigate = jest.fn(async () => true)
    registerWorkbenchNavigationOpenCommand(registry, { navigate })

    const result = await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: WORKBENCH_KNOWLEDGEBASE_DOCUMENTS_TARGET,
        knowledgebaseId: 'kb-1'
      },
      context
    )

    expect(navigate).toHaveBeenCalledWith(['/xpert/knowledges', 'kb-1', 'documents'], undefined)
    expect(result).toEqual({
      success: true,
      status: 'opened',
      target: WORKBENCH_KNOWLEDGEBASE_DOCUMENTS_TARGET,
      knowledgebaseId: 'kb-1'
    })
  })

  it('opens a knowledgebase folder or a concrete document', async () => {
    const registry = new ViewClientCommandRegistry()
    const navigate = jest.fn(async () => true)
    registerWorkbenchNavigationOpenCommand(registry, { navigate })

    const result = await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: WORKBENCH_KNOWLEDGEBASE_DOCUMENTS_TARGET,
        knowledgebaseId: 'kb-1',
        documentId: 'doc-1',
        parentId: 'folder-1'
      },
      context
    )

    expect(navigate).toHaveBeenCalledWith(['/xpert/knowledges', 'kb-1', 'documents', 'doc-1'], {
      queryParams: { parentId: 'folder-1' }
    })
    expect(result).toEqual(expect.objectContaining({ documentId: 'doc-1', parentId: 'folder-1' }))
  })

  it('opens exact knowledge evidence without exposing the source excerpt in the URL', async () => {
    const registry = new ViewClientCommandRegistry()
    const navigate = jest.fn(async () => true)
    registerWorkbenchNavigationOpenCommand(registry, { navigate })

    const result = await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: WORKBENCH_KNOWLEDGEBASE_DOCUMENTS_TARGET,
        knowledgebaseId: 'kb-1',
        documentId: 'doc-1',
        chunkId: 'chunk-17',
        page: 8,
        sourceBlockIds: ['block-3', 'block-4'],
        evidenceText: 'Motor power factor shall be at least 0.85.'
      },
      context
    )

    expect(navigate).toHaveBeenCalledWith(['/xpert/knowledges', 'kb-1', 'documents', 'doc-1'], {
      queryParams: {
        chunkId: 'chunk-17',
        view: 'analysis',
        page: '8',
        block: 'block-3'
      },
      state: {
        knowledgeEvidence: {
          text: 'Motor power factor shall be at least 0.85.',
          chunkId: 'chunk-17',
          page: 8,
          sourceBlockIds: ['block-3', 'block-4']
        }
      }
    })
    expect(result).toEqual(
      expect.objectContaining({
        success: true,
        documentId: 'doc-1',
        chunkId: 'chunk-17',
        page: 8,
        sourceBlockIds: ['block-3', 'block-4']
      })
    )
    expect(JSON.stringify((navigate.mock.calls[0]?.[1] as any)?.queryParams)).not.toContain('power factor')
  })

  it('does not report a cancelled View navigation as opened', async () => {
    const registry = new ViewClientCommandRegistry()
    registerWorkbenchNavigationOpenCommand(registry, { openWorkbenchView: async () => false })
    expect(
      await registry.execute(
        WORKBENCH_NAVIGATION_OPEN_COMMAND,
        { target: WORKBENCH_EXTENSION_VIEW_TARGET, viewKey: 'bid.studio' },
        context
      )
    ).toEqual({ success: false, code: 'navigation_cancelled' })
  })

  it('opens a fixed workbench view with a selected business record', async () => {
    const registry = new ViewClientCommandRegistry()
    const openWorkbenchView = jest.fn(async () => true)
    registerWorkbenchNavigationOpenCommand(registry, { openWorkbenchView })

    const result = await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: WORKBENCH_EXTENSION_VIEW_TARGET,
        viewKey: 'plugin_custom_review',
        selectionId: 'version-1',
        parameters: { section: 'features' }
      },
      context
    )

    expect(openWorkbenchView).toHaveBeenCalledWith({
      viewKey: 'plugin_custom_review',
      selectionId: 'version-1',
      parameters: { section: 'features' }
    })
    expect(result).toEqual(
      expect.objectContaining({
        success: true,
        target: WORKBENCH_EXTENSION_VIEW_TARGET,
        viewKey: 'plugin_custom_review',
        selectionId: 'version-1'
      })
    )
  })

  it('rejects missing knowledgebase id', async () => {
    const registry = new ViewClientCommandRegistry()
    const navigate = jest.fn()
    registerWorkbenchNavigationOpenCommand(registry, { navigate })

    const result = await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: WORKBENCH_KNOWLEDGEBASE_DOCUMENTS_TARGET
      },
      context
    )

    expect(navigate).not.toHaveBeenCalled()
    expect(result).toEqual(
      expect.objectContaining({
        success: false,
        code: 'bad_request'
      })
    )
  })

  it.each([WORKBENCH_ASSISTANT_CONVERSATION_TARGET, WORKBENCH_ASSISTANT_EXECUTION_TARGET])(
    'opens a persisted assistant %s target',
    async (target) => {
      const registry = new ViewClientCommandRegistry()
      const navigate = jest.fn(async () => true)
      const openAssistantConversation = jest.fn(async () => true)
      registerWorkbenchNavigationOpenCommand(registry, { navigate, openAssistantConversation })

      const result = await registry.execute(
        WORKBENCH_NAVIGATION_OPEN_COMMAND,
        {
          target,
          conversationId: 'conversation-1',
          threadId: 'thread-1',
          executionId: 'execution-1',
          xpertId: 'role-assistant-1'
        },
        context
      )

      expect(navigate).not.toHaveBeenCalled()
      expect(openAssistantConversation).toHaveBeenCalledWith({
        conversationId: 'conversation-1',
        threadId: 'thread-1',
        executionId: 'execution-1',
        xpertId: 'role-assistant-1'
      })
      expect(result).toEqual({
        success: true,
        status: 'opened',
        target,
        conversationId: 'conversation-1',
        threadId: 'thread-1',
        executionId: 'execution-1',
        xpertId: 'role-assistant-1'
      })
    }
  )

  it('rejects an execution target without an execution id', async () => {
    const registry = new ViewClientCommandRegistry()
    const openAssistantConversation = jest.fn()
    registerWorkbenchNavigationOpenCommand(registry, { openAssistantConversation })
    const result = await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: WORKBENCH_ASSISTANT_EXECUTION_TARGET,
        conversationId: 'conversation-1'
      },
      context
    )
    expect(result).toMatchObject({ success: false, code: 'bad_request' })
    expect(openAssistantConversation).not.toHaveBeenCalled()
  })

  it('returns the canonical Assistant conversation scope resolved by the host', async () => {
    const registry = new ViewClientCommandRegistry()
    const openAssistantConversation = jest.fn(async () => ({
      conversationId: 'conversation-1',
      threadId: 'canonical-thread-1',
      xpertId: 'role-assistant-current',
      projectId: 'case-project-1',
      isExternalAssistant: true
    }))
    registerWorkbenchNavigationOpenCommand(registry, { openAssistantConversation })

    const result = await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: WORKBENCH_ASSISTANT_CONVERSATION_TARGET,
        conversationId: 'conversation-1',
        threadId: 'canonical-thread-1',
        xpertId: 'spoofed-role-assistant',
        projectId: 'case-project-1'
      },
      context
    )

    expect(openAssistantConversation).toHaveBeenCalledWith({
      conversationId: 'conversation-1',
      threadId: 'canonical-thread-1',
      xpertId: 'spoofed-role-assistant',
      projectId: 'case-project-1'
    })
    expect(result).toEqual({
      success: true,
      status: 'opened',
      target: WORKBENCH_ASSISTANT_CONVERSATION_TARGET,
      conversationId: 'conversation-1',
      threadId: 'canonical-thread-1',
      xpertId: 'role-assistant-current',
      projectId: 'case-project-1',
      isExternalAssistant: true
    })
  })

  it('opens the assistant in the requested project workspace', async () => {
    const registry = new ViewClientCommandRegistry()
    const openAssistantProject = jest.fn(async () => true)
    registerWorkbenchNavigationOpenCommand(registry, { openAssistantProject })

    const result = await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: WORKBENCH_ASSISTANT_PROJECT_TARGET,
        projectId: 'project-1'
      },
      context
    )

    expect(openAssistantProject).toHaveBeenCalledWith({ projectId: 'project-1' })
    expect(result).toEqual({
      success: true,
      status: 'opened',
      target: WORKBENCH_ASSISTANT_PROJECT_TARGET,
      projectId: 'project-1'
    })
  })

  it('forwards the requested business View with the Project and reports cancellation', async () => {
    const registry = new ViewClientCommandRegistry()
    const openAssistantProject = jest.fn(async () => false)
    registerWorkbenchNavigationOpenCommand(registry, { openAssistantProject })
    const result = await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: WORKBENCH_ASSISTANT_PROJECT_TARGET,
        projectId: 'project-b',
        viewKey: 'studio',
        selectionId: 'case-b',
        parameters: { tab: 'features', invalid: { nested: true } }
      },
      context
    )
    expect(openAssistantProject).toHaveBeenCalledWith({
      projectId: 'project-b',
      view: { viewKey: 'studio', selectionId: 'case-b', parameters: { tab: 'features' } }
    })
    expect(result).toMatchObject({ success: false, code: 'navigation_cancelled' })
  })

  it('rejects assistant project navigation without a project id', async () => {
    const registry = new ViewClientCommandRegistry()
    const openAssistantProject = jest.fn(async () => true)
    registerWorkbenchNavigationOpenCommand(registry, { openAssistantProject })

    const result = await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: WORKBENCH_ASSISTANT_PROJECT_TARGET
      },
      context
    )

    expect(openAssistantProject).not.toHaveBeenCalled()
    expect(result).toEqual(expect.objectContaining({ success: false, code: 'bad_request' }))
  })

  it('does not fall back to the legacy chat route when the host has no embedded chatkit opener', async () => {
    const registry = new ViewClientCommandRegistry()
    const navigate = jest.fn(async () => true)
    registerWorkbenchNavigationOpenCommand(registry, { navigate })

    const result = await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: WORKBENCH_ASSISTANT_CONVERSATION_TARGET,
        conversationId: 'conversation-1',
        threadId: 'thread-1'
      },
      context
    )

    expect(navigate).not.toHaveBeenCalled()
    expect(result).toEqual({
      success: false,
      code: 'unsupported',
      message: 'Assistant conversation opening is not available in this host.'
    })
  })

  it('rejects unsupported navigation targets', async () => {
    const registry = new ViewClientCommandRegistry()
    const navigate = jest.fn()
    registerWorkbenchNavigationOpenCommand(registry, { navigate })

    const result = await registry.execute(
      WORKBENCH_NAVIGATION_OPEN_COMMAND,
      {
        target: 'settings.billing',
        knowledgebaseId: 'kb-1'
      },
      context
    )

    expect(navigate).not.toHaveBeenCalled()
    expect(result).toEqual(
      expect.objectContaining({
        success: false,
        code: 'unsupported_target'
      })
    )
  })
})
