import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import { AiModelTypeEnum } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { KnowledgebaseService } from '../../knowledgebase/management/knowledgebase.service'
import { PromptWorkflowService } from '../../prompt-workflow/prompt-workflow.service'
import { SkillPackageService } from '../../skill-package/skill-package.service'
import { ListWorkspaceSkillsQuery } from '../../xpert-agent/queries/index'
import { XpertAgentService } from '../../xpert-agent/xpert-agent.service'
import { XpertToolsetService } from '../../xpert-toolset/xpert-toolset.service'
import { Xpert } from '../xpert.entity'
import { AuthoringResources } from './authoring-resources.service'

async function fixture() {
    const queries = { execute: jest.fn() }
    const agents = { getMiddlewareStrategies: jest.fn() }
    const toolsets = { getAllByWorkspace: jest.fn(), afterLoad: jest.fn() }
    const knowledge = { getAllByWorkspace: jest.fn() }
    const skills = { createWorkspaceSkillPackage: jest.fn(), uninstallSkillPackageInWorkspace: jest.fn() }
    const workflows = { archiveInWorkspaceByKey: jest.fn(), upsertInWorkspaceByKey: jest.fn() }
    const module = await Test.createTestingModule({
        providers: [
            AuthoringResources,
            { provide: QueryBus, useValue: queries },
            { provide: XpertAgentService, useValue: agents },
            { provide: XpertToolsetService, useValue: toolsets },
            { provide: KnowledgebaseService, useValue: knowledge },
            { provide: SkillPackageService, useValue: skills },
            { provide: PromptWorkflowService, useValue: workflows }
        ]
    }).compile()
    return { module, queries, agents, knowledge, skills, toolsets, workflows, service: module.get(AuthoringResources) }
}
afterEach(() => jest.restoreAllMocks())

it('projects only catalog fields from the authorized workspace', async () => {
    const { module, service, agents, knowledge, toolsets } = await fixture()
    try {
        const user = { id: 'editor' }
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue(user)
        agents.getMiddlewareStrategies.mockReturnValue([
            { meta: { name: 'assistant-creation', options: { key: 'private' } } }
        ])
        toolsets.getAllByWorkspace.mockResolvedValue({ items: [] })
        toolsets.afterLoad.mockResolvedValue([{ id: 'tool', name: 'Search', credentials: 'private' }])
        knowledge.getAllByWorkspace.mockResolvedValue({ items: [{ id: 'kb', name: 'Docs', options: 'private' }] })
        const data = [service.middlewares(), await service.listToolsets('ws'), await service.knowledgebases('ws')]
        expect(data.map((c) => c.items[0].name)).toEqual(['assistant-creation', 'Search', 'Docs'])
        expect(JSON.stringify(data)).not.toContain('private')
        for (const source of [knowledge, toolsets])
            expect(source.getAllByWorkspace).toHaveBeenCalledWith('ws', {}, false, user)
    } finally {
        await module.close()
    }
})

it('matches the draft model by connection and model without exposing connection secrets', async () => {
    const { module, service, queries } = await fixture()
    try {
        const row = Object.assign(new Xpert(), {
            draft: {
                team: { agent: { key: 'agent', copilotModel: { copilotId: 'current', model: 'demo' } } },
                nodes: [],
                connections: []
            }
        })
        queries.execute.mockImplementation(({ type }) =>
            type === AiModelTypeEnum.LLM
                ? ['other', 'current'].map((id) => ({
                      id,
                      credentials: 'private',
                      providerWithModels: { provider: 'test', models: [{ model: 'demo' }] }
                  }))
                : []
        )
        const models = await service.models(row)
        expect(models.items.map((m) => m.isCurrentModel)).toEqual([false, true])
        expect(JSON.stringify(models)).not.toContain('private')
        queries.execute.mockResolvedValue([])
        expect((await service.models(row)).items).toEqual([])
    } finally {
        await module.close()
    }
})

it('uses a unique skill in the selected workspace and rejects ambiguous or missing names', async () => {
    const { module, service, queries, skills } = await fixture()
    try {
        queries.execute.mockResolvedValue([{ id: 'one', metadata: { name: 'Review' }, content: 'private' }])
        expect(await service.skillId('ws', 'review')).toBe('one')
        expect(queries.execute).toHaveBeenCalledWith(new ListWorkspaceSkillsQuery('ws'))
        expect(JSON.stringify(await service.listSkills('ws'))).not.toContain('private')
        await expect(service.skillId('ws', 'missing')).rejects.toThrow(/skillId/)
        queries.execute.mockResolvedValue([
            { id: 'one', name: 'review' },
            { id: 'two', name: 'Review' }
        ])
        await expect(service.skillId('ws', 'review')).rejects.toThrow(/skillId/)
        expect(skills.uninstallSkillPackageInWorkspace).not.toHaveBeenCalled()
    } finally {
        await module.close()
    }
})

it('keeps skill and workflow mutations in the selected workspace', async () => {
    const { module, service, skills, workflows } = await fixture()
    try {
        const input = { userIntent: 'review', skillMarkdown: 'content' }
        skills.createWorkspaceSkillPackage.mockResolvedValue({ skillPackage: { id: 'one', name: 'review' } })
        expect(await service.createSkill('ws', input)).toMatchObject({ id: 'one', workspaceId: 'ws' })
        expect(skills.createWorkspaceSkillPackage).toHaveBeenCalledWith('ws', input)
        await service.deleteSkill('ws', 'one')
        expect(skills.uninstallSkillPackageInWorkspace).toHaveBeenCalledWith('ws', 'one')
        const workflow = { id: 'two', name: 'summarize' }
        workflows.upsertInWorkspaceByKey.mockResolvedValue({ operation: 'updated', workflow })
        workflows.archiveInWorkspaceByKey.mockResolvedValue({ operation: 'deleted', workflow })
        await service.editWorkflow('ws', 'summarize', { template: '{{args}}' })
        expect(workflows.upsertInWorkspaceByKey).toHaveBeenCalledWith('ws', 'summarize', { template: '{{args}}' })
        await service.editWorkflow('ws', 'summarize', null)
        expect(workflows.archiveInWorkspaceByKey).toHaveBeenCalledWith('ws', 'summarize')
    } finally {
        await module.close()
    }
})
