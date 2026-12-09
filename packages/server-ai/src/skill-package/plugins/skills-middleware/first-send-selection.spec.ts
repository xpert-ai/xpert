jest.mock('../../skill-package.entity', () => ({
    SkillPackage: class SkillPackage {}
}))

jest.mock('../../skill-package.service', () => ({
    SkillPackageService: class SkillPackageService {}
}))

jest.mock('../../../skill-repository/repository-index/skill-repository-index.service', () => ({
    SkillRepositoryIndexService: class SkillRepositoryIndexService {}
}))

jest.mock('../../../xpert-workspace', () => ({
    getWorkspaceRoot: jest.fn(() => '/workspace-root')
}))

jest.mock('../../../xpert-workspace/workspace.entity', () => ({
    XpertWorkspace: class XpertWorkspace {}
}))

jest.mock('../../../sandbox', () => ({
    SandboxAcquireBackendCommand: class SandboxAcquireBackendCommand {
        constructor(public readonly payload: unknown) {}
    },
    SandboxCopyTreeCommand: class SandboxCopyTreeCommand {
        constructor(
            public readonly sandbox: unknown,
            public readonly copyTree: unknown
        ) {}
    }
}))

import { AIMessage, SystemMessage } from '@langchain/core/messages'
import { createRuntimeSkillCapabilityId } from '@xpert-ai/contracts'
import { SkillsMiddleware } from './index'
import type { SkillPromptMetadata } from './skill-types'

class SelectionMiddleware extends SkillsMiddleware {
    readonly loaded = jest.fn(
        async (_root: string, ids: string[], workspaceId: string): Promise<SkillPromptMetadata[]> =>
            ids.map((id) => ({
                id,
                name: id,
                description: 'Authoring rules',
                workspaceId,
                version: '1',
                path: `/runtime/${id}/SKILL.md`
            }))
    )
    protected override loadSkillMetadata(root: string, ids: string[], workspaceId: string) {
        return this.loaded(root, ids, workspaceId)
    }
    protected override async loadProjectSkillMetadata(): Promise<SkillPromptMetadata[]> {
        return []
    }
}

const qualified = (type: 'xpert' | 'project', ownerId: string, skillId = 'writing') =>
    createRuntimeSkillCapabilityId({ type, ownerId, skillId })

describe('Assistant skill identity across first-send Project creation', () => {
    it.each([null, 'new-project'])('loads the same selection in scope %s', async (projectId) => {
        const middleware = new SelectionMiddleware({} as never, {} as never, {} as never, {} as never)
        const instance = await middleware.createMiddleware(
            { skills: ['writing'] },
            {
                tenantId: 'tenant',
                userId: 'user',
                workspaceId: 'workspace',
                xpertId: 'assistant',
                projectId,
                node: {} as never,
                tools: new Map(),
                runtime: {} as never
            }
        )
        const handler = jest.fn(async (request) => request)
        await instance.wrapModelCall(
            {
                state: { selectedSkillIds: [qualified('xpert', 'assistant')], selectedSkillWorkspaceId: 'workspace' },
                runtime: { configurable: { sandbox: { workingDirectory: '/runtime' } } },
                systemMessage: new SystemMessage('base')
            } as never,
            handler
        )
        expect(middleware.loaded).toHaveBeenCalledWith(expect.any(String), ['writing'], 'workspace')
        expect(handler.mock.calls[0][0].systemMessage.content).toContain('writing/SKILL.md')
    })

    it('keeps legacy Workspace selections but ignores foreign Assistant and Project references outside a Project', async () => {
        const middleware = new SelectionMiddleware({} as never, {} as never, {} as never, {} as never)
        const instance = await middleware.createMiddleware(
            {},
            {
                tenantId: 'tenant',
                userId: 'user',
                workspaceId: 'workspace',
                xpertId: 'assistant',
                projectId: null,
                node: {} as never,
                tools: new Map(),
                runtime: {} as never
            }
        )
        await instance.wrapModelCall(
            {
                state: { selectedSkillIds: ['legacy', qualified('xpert', 'another'), qualified('project', 'another')] },
                runtime: { configurable: { sandbox: { workingDirectory: '/runtime' } } },
                systemMessage: new SystemMessage('base')
            } as never,
            jest.fn(async () => new AIMessage('ok'))
        )
        expect(middleware.loaded).toHaveBeenCalledWith(expect.any(String), ['legacy'], 'workspace')
    })
})
