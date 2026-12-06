import { Test, type TestingModule } from '@nestjs/testing'
import { AGENT_PROJECT_ADAPTERS as refs } from '@xpert-ai/contracts'
import type { ProjectPipelineOperationContext } from '@xpert-ai/plugin-sdk'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { AgentProjectApprovalPolicy } from './project-approval.policy'
import { projectApprovalSelection } from './project-approval.constants'

describe('file Pipeline human approval policy', () => {
    let module: TestingModule, policy: AgentProjectApprovalPolicy
    const access = { listReadable: jest.fn() }
    const context: ProjectPipelineOperationContext = {
        projectId: 'project',
        actor: { tenantId: 'tenant', userId: 'owner' },
        idempotencyKey: 'decision',
        work: {
            instanceId: 'instance',
            runId: 'run',
            roundId: 'round',
            nodeInstanceId: 'gate',
            operationId: 'operation',
            inputDigest: 'digest',
            generation: 1
        },
        subjects: [],
        context: {},
        parameters: {},
        inputs: {
            previous: {
                kind: 'evidence',
                value: {
                    resolverRef: refs.evidence,
                    schemaRef: refs.evidenceSchema,
                    objectKey: 'plan',
                    version: '1',
                    digest: 'digest'
                }
            }
        }
    }
    const input = {
        candidateSelectionKey: projectApprovalSelection,
        outcome: 'approved',
        approval: { projectRoles: ['owner'] as const },
        evidence: []
    }
    beforeEach(async () => {
        module = await Test.createTestingModule({
            providers: [AgentProjectApprovalPolicy, { provide: ProjectAccessRuntimeService, useValue: access }]
        }).compile()
        policy = module.get(AgentProjectApprovalPolicy)
        access.listReadable.mockReset().mockResolvedValue([{ role: 'owner', archived: false }])
    })
    afterEach(() => module.close())
    const decision = () => ({ ...input, approval: { projectRoles: ['owner' as const] } })
    it('never produces an automatic approval', async () => {
        expect(await policy.evaluate()).toEqual({ status: 'blocked', code: 'HUMAN_DECISION_REQUIRED' })
        expect(access.listReadable).not.toHaveBeenCalled()
    })
    it('allows a scoped human, leaving assignment membership to the transactional decision service', async () => {
        expect(await policy.authorizeDecision(context, decision())).toBe(true)
        expect(access.listReadable).toHaveBeenCalledWith({ actor: context.actor, projectIds: ['project'] })
    })
    it.each(['assistant', 'viewer'])('rejects %s even with a declared assignment', async (role) => {
        access.listReadable.mockResolvedValue([{ role, archived: false }])
        expect(await policy.authorizeDecision(context, decision())).toBe(false)
    })
    it('rejects revoked, archived, unassigned and unknown selections', async () => {
        access.listReadable.mockResolvedValue([])
        expect(await policy.authorizeDecision(context, decision())).toBe(false)
        access.listReadable.mockResolvedValue([{ role: 'owner', archived: true }])
        expect(await policy.authorizeDecision(context, decision())).toBe(false)
        expect(await policy.authorizeDecision(context, { ...decision(), approval: undefined })).toBe(false)
        expect(await policy.authorizeDecision(context, { ...decision(), candidateSelectionKey: 'anyone' })).toBe(false)
        expect(await policy.authorizeDecision({ ...context, inputs: {} }, decision())).toBe(false)
    })
})
