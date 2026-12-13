jest.mock('yargs', () => ({ __esModule: true, default: () => ({ argv: {} }) }))

import { ForbiddenException, NotFoundException } from '@nestjs/common'
import { IApiPrincipal, IXpert, SecretTokenBindingType, UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { AgentInvocationBuildContext, AgentInvocationGraphService } from './agent-invocation-graph.service'
import { XpertCollaborator } from '../shared/agent/xpert'
import { GetAccessiblePublishedXpertQuery } from '../xpert/published-agent/get-accessible-published-xpert.query'

function fixture() {
    const actor: IApiPrincipal = {
        id: 'visitor',
        tenantId: 'tenant',
        type: UserType.COMMUNICATION,
        principalType: 'client_secret',
        clientSecretBindingType: SecretTokenBindingType.PUBLIC_XPERT,
        clientSecretId: 'session',
        resourceScope: { kind: 'assistant', xpertId: 'parent' }
    }
    jest.spyOn(RequestContext, 'currentApiPrincipal').mockReturnValue(actor)
    const queries = { execute: jest.fn() }
    const commands = { execute: jest.fn() }
    const build = jest.spyOn(XpertCollaborator, 'build')
    const service = new AgentInvocationGraphService(
        commands as never,
        queries as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never
    )
    const context: AgentInvocationBuildContext = {
        xpertId: 'parent',
        agentKey: 'leader',
        caller: { id: 'parent', tenantId: 'tenant' },
        options: { mute: [] } as never,
        occupiedNames: [],
        parallelToolCalls: true
    }
    const target = {
        id: 'private',
        slug: 'private_expert',
        description: 'Delegate task',
        agent: { key: 'child' }
    } as IXpert
    return { actor, queries, commands, build, service, context, target }
}

describe('public collaborator compilation', () => {
    afterEach(() => jest.restoreAllMocks())

    it.each([
        new ForbiddenException('You do not have access to this assistant.'),
        new NotFoundException('Assistant unavailable')
    ])('keeps a denied dependency as a non-executing tool without aborting the parent (%s)', async (error) => {
        const f = fixture()
        f.queries.execute.mockRejectedValue(error)
        const tools = await f.service.compileExperts([f.target], f.context)
        expect(tools.map((t) => t.name)).toEqual(['private_expert'])
        expect(f.queries.execute).toHaveBeenCalledWith(new GetAccessiblePublishedXpertQuery('private'))
        expect(f.build).not.toHaveBeenCalled()
        const result = await tools[0].invoke({ input: 'Read private project' })
        expect(JSON.parse(String(result))).toEqual({
            status: 'error',
            code: 'assistant_access_denied',
            message: error.message,
            execution: 'not_started',
            retryable: false
        })
        expect(f.commands.execute).not.toHaveBeenCalled()
        expect(f.actor.resourceScope).toEqual({ kind: 'assistant', xpertId: 'parent' })
        expect(f.context.options.mute).toEqual([])
        // Denied collaborators are never included in a parallel execution tool.
        expect(tools).toHaveLength(1)
    })

    it('propagates infrastructure failures without misreporting authorization', async () => {
        const f = fixture()
        f.queries.execute.mockRejectedValue(new Error('database unavailable'))
        await expect(f.service.compileExperts([f.target], f.context)).rejects.toThrow('database unavailable')
        expect(f.build).not.toHaveBeenCalled()
    })

    it('preserves non-public compilation and errors', async () => {
        const f = fixture()
        f.actor.clientSecretBindingType = SecretTokenBindingType.USER_XPERT
        f.build.mockRejectedValue(new ForbiddenException('Existing denial'))
        await expect(f.service.compileExperts([f.target], f.context)).rejects.toThrow('Existing denial')
        expect(f.queries.execute).not.toHaveBeenCalled()
        expect(f.build).toHaveBeenCalledTimes(1)
    })

    it('retains tool name collision checks before attempting resource access', async () => {
        const f = fixture()
        f.context.occupiedNames = ['private_expert']
        await expect(f.service.compileExperts([f.target], f.context)).rejects.toThrow()
        expect(f.queries.execute).not.toHaveBeenCalled()
        expect(f.build).not.toHaveBeenCalled()
    })
})
