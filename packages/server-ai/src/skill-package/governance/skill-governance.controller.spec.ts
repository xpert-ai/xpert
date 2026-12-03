import { SkillAssistantDeliveryService } from './skill-assistant-delivery.service'
import { SKILL_ASSISTANT_ADAPTERS } from './skill-assistant-delivery.adapters'
import { SkillManagementRuntimeService } from './skill-management-runtime.service'
import { SkillEngineeringRuntimeService } from './skill-engineering-runtime.service'
import { SkillUsageFeedbackCapabilityProvider } from './skill-usage-feedback.capability'
import { XpertAgentModule } from '../../xpert-agent/xpert-agent.module'
import { SandboxToolsCapabilityProvider } from '../../xpert-template/capabilities/builtin-capabilities'
import { AgentMiddlewareRegistry } from '@xpert-ai/plugin-sdk'
import { StartSkillDeliveryHandler } from './commands/handlers/start-skill-delivery.handler'
import { SkillRequestService } from './skill-request.service'
import { SkillRequestController } from './skill-request.controller'
import { AdoptSkillVersionHandler } from './commands/handlers/adopt-skill-version.handler'
import { AgentEvolutionModule } from '../../agent-evolution/agent-evolution.module'
import { SandboxModule } from '../../sandbox/sandbox.module'
import { WorkspaceFilesRuntimeModule } from '../../shared/runtime/workspace-files-runtime.module'
import { WorkspaceFilesRuntimeCapabilityService } from '../../shared/runtime/workspace-files-runtime-capability.service'
import { SandboxJobRuntimeCapabilityService } from '../../sandbox/sandbox-job/sandbox-job-runtime-capability.service'
import { SkillEvaluationService } from './skill-evaluation.service'
import { SkillEvolutionProvider } from './skill-evolution.provider'
import { SubmitSkillChangeHandler } from './commands/handlers/submit-skill-change.handler'
import { installGovernanceTestAuthentication } from './skill-governance-http.test-fixture'
import { Global, Module, ForbiddenException, type INestApplication } from '@nestjs/common'
import { Test } from '@nestjs/testing'
import { DataSource } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { SkillGovernanceController } from './skill-governance.controller'
import { SkillEvaluationController } from './skill-evaluation.controller'
import { FreezeSkillEvaluationSuiteHandler } from './commands/handlers/freeze-skill-evaluation-suite.handler'
import { SkillImprovementService } from './skill-improvement.service'
import { SkillPipelineService } from './skill-pipeline.service'
import { SkillDeliveryPreparationService } from './skill-delivery-preparation.service'
import { SKILL_PIPELINE_ADAPTERS } from './skill-pipeline.adapters'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillGovernanceModule } from './skill-governance.module'
import { SkillParticipantsService } from './skill-participants.service'
import { SkillGitSourceService } from './skill-git-source.service'
import { SkillRepositoryModule } from '../../skill-repository/skill-repository.module'
import { SkillRepositoryService } from '../../skill-repository/skill-repository.service'
import { SkillSourceVersionControlService } from '../../skill-repository/version-control/skill-source-version-control.service'
import { XpertProjectAccessModule } from '../../xpert-project/project-access.module'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'

@Global()
@Module({
    providers: [
        {
            provide: DataSource,
            useValue: {
                entityMetadatas: [],
                options: { type: 'postgres' },
                getRepository: () => ({})
            }
        }
    ],
    exports: [DataSource]
})
class DatabaseFixtureModule {}

@Module({
    providers: [
        { provide: SkillRepositoryService, useValue: {} },
        { provide: SkillSourceVersionControlService, useValue: {} }
    ],
    exports: [SkillRepositoryService, SkillSourceVersionControlService]
})
class SourceFixtureModule {}

@Module({
    providers: [
        { provide: XpertProjectAccessService, useValue: {} },
        { provide: ProjectAccessRuntimeService, useValue: {} }
    ],
    exports: [XpertProjectAccessService, ProjectAccessRuntimeService]
})
class AccessFixtureModule {}

@Module({})
class EvolutionFixtureModule {}
@Module({
    providers: [
        { provide: SandboxJobRuntimeCapabilityService, useValue: {} },
        { provide: SandboxToolsCapabilityProvider, useValue: {} }
    ],
    exports: [SandboxJobRuntimeCapabilityService, SandboxToolsCapabilityProvider]
})
class SandboxFixtureModule {}
@Module({
    providers: [{ provide: AgentMiddlewareRegistry, useValue: {} }],
    exports: [AgentMiddlewareRegistry]
})
class AgentFixtureModule {}
@Module({
    providers: [{ provide: WorkspaceFilesRuntimeCapabilityService, useValue: {} }],
    exports: [WorkspaceFilesRuntimeCapabilityService]
})
class FilesFixtureModule {}

it('assembles the production governance module with explicit access, source and snapshot imports', async () => {
    const module = await Test.createTestingModule({ imports: [DatabaseFixtureModule, SkillGovernanceModule] })
        .overrideModule(AgentEvolutionModule)
        .useModule(EvolutionFixtureModule)
        .overrideModule(SandboxModule)
        .useModule(SandboxFixtureModule)
        .overrideModule(XpertAgentModule)
        .useModule(AgentFixtureModule)
        .overrideModule(WorkspaceFilesRuntimeModule)
        .useModule(FilesFixtureModule)
        .overrideModule(SkillRepositoryModule)
        .useModule(SourceFixtureModule)
        .overrideModule(XpertProjectAccessModule)
        .useModule(AccessFixtureModule)
        .compile()
    try {
        await module.init()
        expect(module.get(SkillManagementRuntimeService)).toBeInstanceOf(SkillManagementRuntimeService)
        expect(module.get(SkillEngineeringRuntimeService)).toBeInstanceOf(SkillEngineeringRuntimeService)
        expect(module.get(SkillUsageFeedbackCapabilityProvider)).toBeInstanceOf(SkillUsageFeedbackCapabilityProvider)
        expect(module.get(StartSkillDeliveryHandler)).toBeInstanceOf(StartSkillDeliveryHandler)
        expect(module.get(SkillRequestService)).toBeInstanceOf(SkillRequestService)
        expect(module.get(SkillRequestController)).toBeInstanceOf(SkillRequestController)
        expect(module.get(AdoptSkillVersionHandler)).toBeInstanceOf(AdoptSkillVersionHandler)
        expect(module.get(SkillEvaluationService)).toBeInstanceOf(SkillEvaluationService)
        expect(module.get(SkillEvolutionProvider)).toBeInstanceOf(SkillEvolutionProvider)
        expect(module.get(SkillParticipantsService)).toBeInstanceOf(SkillParticipantsService)
        expect(module.get(SubmitSkillChangeHandler)).toBeInstanceOf(SubmitSkillChangeHandler)
        expect(module.get(SkillGovernanceService)).toBeInstanceOf(SkillGovernanceService)
        expect(module.get(SkillImprovementService)).toBeInstanceOf(SkillImprovementService)
        expect(module.get(SkillPipelineService)).toBeInstanceOf(SkillPipelineService)
        expect(module.get(SkillDeliveryPreparationService)).toBeInstanceOf(SkillDeliveryPreparationService)
        expect(module.get(SkillAssistantDeliveryService)).toBeInstanceOf(SkillAssistantDeliveryService)
        for (const adapter of [...SKILL_PIPELINE_ADAPTERS, ...SKILL_ASSISTANT_ADAPTERS])
            expect(module.get(adapter)).toBeInstanceOf(adapter)
        expect(module.get(SkillGitSourceService)).toBeInstanceOf(SkillGitSourceService)
        expect(module.get(SkillGovernanceController)).toBeInstanceOf(SkillGovernanceController)
        expect(module.get(SkillEvaluationController)).toBeInstanceOf(SkillEvaluationController)
        expect(module.get(FreezeSkillEvaluationSuiteHandler)).toBeInstanceOf(FreezeSkillEvaluationSuiteHandler)
    } finally {
        await module.close()
    }
})

describe('managed skill HTTP validation and guard wiring', () => {
    let app: INestApplication, base: string
    let authenticationAttempts: string[]
    const service = { register: jest.fn(), catalog: jest.fn(), get: jest.fn(), summary: jest.fn() }
    const input = () => ({
        engineeringProjectId: randomUUID(),
        source: { repositoryId: randomUUID(), commit: 'a'.repeat(40), skillPath: 'skills/example' },
        name: '  Example  ',
        description: '  Useful skill  ',
        reviewerIds: [randomUUID()]
    })
    beforeAll(async () => {
        const module = await Test.createTestingModule({
            controllers: [SkillGovernanceController],
            providers: [{ provide: SkillGovernanceService, useValue: service }]
        }).compile()
        app = module.createNestApplication()
        authenticationAttempts = installGovernanceTestAuthentication(app)
        await app.listen(0, '127.0.0.1')
        base = `${await app.getUrl()}/skills/governance`
    })
    afterAll(async () => {
        await app?.close()
    })
    beforeEach(() => {
        jest.resetAllMocks()
        authenticationAttempts.length = 0
        service.register.mockResolvedValue({ id: randomUUID(), revision: 1 })
        service.catalog.mockResolvedValue({ items: [], total: 0 })
        service.get.mockResolvedValue({ id: randomUUID() })
        service.summary.mockImplementation((row) => row)
    })
    const post = (value: object, authorization = 'Bearer fixture') =>
        fetch(base, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: authorization },
            body: JSON.stringify(value)
        })
    const get = (suffix = '') => fetch(base + suffix, { headers: { Authorization: 'Bearer fixture' } })

    it.each(['Bearer fixture', 'Basic fixture'])(
        'uses only the global authentication chain for %s',
        async (authorization) => {
            expect((await post(input(), authorization)).status).toBe(201)
            expect(authenticationAttempts).toEqual(authorization.startsWith('Bearer') ? ['jwt'] : ['jwt', 'basic'])
            expect(service.register).toHaveBeenCalledTimes(1)
        }
    )

    it('requires authentication before invoking registration', async () => {
        expect((await post(input(), '')).status).toBe(401)
        expect(service.register).not.toHaveBeenCalled()
    })

    it('normalizes registration input and preserves domain access denials', async () => {
        const body = input()
        expect((await post(body)).status).toBe(201)
        expect(service.register).toHaveBeenCalledWith({ ...body, name: 'Example', description: 'Useful skill' })
        service.register.mockRejectedValueOnce(new ForbiddenException({ code: 'project_access_denied' }))
        const response = await post(body)
        expect(response.status).toBe(403)
        expect(await response.json()).toMatchObject({ code: 'project_access_denied' })
    })

    it('rejects invalid fields and client identity overrides before domain work', async () => {
        const body = input()
        for (const invalid of [
            { ...body, tenantId: randomUUID() },
            { ...body, organizationId: randomUUID() },
            { ...body, maintainerId: randomUUID() },
            { ...body, reviewerIds: [] },
            { ...body, reviewerIds: ['invalid'] },
            { ...body, engineeringProjectId: '../project' },
            { ...body, source: { ...body.source, commit: 'main' } },
            { ...body, source: { ...body.source, skillPath: '../private' } },
            { ...body, source: { ...body.source, credentials: 'secret' } },
            { ...body, name: '  ' }
        ]) {
            const response = await post(invalid)
            expect(response.status).toBe(400)
            expect(await response.json()).toMatchObject({ code: 'skill_request_invalid' })
        }
        expect(service.register).not.toHaveBeenCalled()
    })

    it('applies catalog defaults, numeric conversion and search trimming at the HTTP boundary', async () => {
        expect((await get()).status).toBe(200)
        expect(service.catalog).toHaveBeenLastCalledWith({ page: 1, pageSize: 20, search: '' })
        expect((await get('?page=2&pageSize=5&search=%20Example%20')).status).toBe(200)
        expect(service.catalog).toHaveBeenLastCalledWith({ page: 2, pageSize: 5, search: 'Example' })
        service.catalog.mockClear()
        for (const suffix of [
            '?page=0',
            '?page=1.5',
            '?pageSize=101',
            '?page=abc',
            '?tenantId=override',
            '?search=' + 'x'.repeat(201)
        ])
            expect((await get(suffix)).status).toBe(400)
        expect(service.catalog).not.toHaveBeenCalled()
    })

    it('validates detail IDs before invoking the service', async () => {
        const id = randomUUID()
        expect((await get(`/${id}`)).status).toBe(200)
        expect(service.get).toHaveBeenCalledWith(id)
        service.get.mockClear()
        expect((await get('/not-a-uuid')).status).toBe(400)
        expect(service.get).not.toHaveBeenCalled()
    })
})
