import { randomUUID } from 'node:crypto'
import { Reflector } from '@nestjs/core'
import { IsNull, In } from 'typeorm'
import {
    SKILL_ENGINEERING_PROJECT_TYPE,
    UserType,
    type IUser,
    type RegisterManagedSkill,
    type SkillEvaluationSuiteInput
} from '@xpert-ai/contracts'
import {
    RequestContext,
    DefaultRuntimeCapabilityRegistry,
    SkillEngineeringManagementRuntimeCapability,
    createRuntimeCapability,
    type SkillEngineeringManagementApi,
    type ISkillSourceVersionControl
} from '@xpert-ai/plugin-sdk'
import { RuntimeCapabilityProviderExplorer } from '../../shared/runtime/runtime-capability-provider-explorer.service'
import { skillSourceFixture, testSkillSource } from '../../skill-repository/version-control/skill-source.test-fixture'
import { SkillManagementRuntimeService } from './skill-management-runtime.service'
import { FreezeSkillEvaluationSuiteCommand } from './commands/index'

const control = (): ISkillSourceVersionControl => ({
    kind: 'git',
    capabilities: { readRevision: true, writeCandidate: true, changeRequests: true, publicationReachability: true },
    readRevision: jest.fn(),
    prepareCandidate: jest.fn(),
    resolveMergedRevision: jest.fn(),
    assertReachable: jest.fn()
})

describe('Workbench skill management runtime boundary', () => {
    let source: Awaited<ReturnType<typeof skillSourceFixture>>, service: SkillManagementRuntimeService
    let api: SkillEngineeringManagementApi,
        actor: { tenantId: string; organizationId: string; userId: string },
        user: IUser
    const tenantId = randomUUID(),
        organizationId = randomUUID(),
        userId = randomUUID(),
        ownerId = randomUUID(),
        reviewerId = randomUUID(),
        projectId = randomUUID()
    const project = { ...SKILL_ENGINEERING_PROJECT_TYPE, id: projectId, name: 'Units engineering', ownerId }
    const projects = { assertCanManage: jest.fn() },
        repositories = { find: jest.fn() },
        members = { find: jest.fn() },
        users = { find: jest.fn() }
    const governance = { identity: () => actor, register: jest.fn(), skills: { findOne: jest.fn() } },
        commands = { execute: jest.fn() }
    const registration = (): RegisterManagedSkill => ({
        engineeringProjectId: projectId,
        source: { repositoryId: randomUUID(), skillPath: 'skills/units', commit: 'a'.repeat(40) },
        name: ' Units ',
        description: ' Convert lengths ',
        reviewerIds: [reviewerId]
    })
    const suite = (): SkillEvaluationSuiteInput => ({
        requestId: randomUUID(),
        expectedRevision: 2,
        interpreter: 'node',
        entrypoint: 'run.js',
        cases: [{ key: 'valid', input: '{"mm":1}', expected: '{"m":"0.001"}' }]
    })
    beforeEach(async () => {
        jest.resetAllMocks()
        source = await skillSourceFixture()
        source.scope(tenantId, organizationId)
        actor = { tenantId, organizationId, userId }
        user = { id: userId, type: UserType.USER, isActive: true }
        jest.spyOn(RequestContext, 'currentUser').mockImplementation(() => user)
        for (const name of ['github', 'gitea', 'custom-forge']) source.registry.upsert(testSkillSource(name, control()))
        source.registry.upsert(testSkillSource('zip'))
        source.registry.upsert(
            testSkillSource('unimplemented-git', {
                kind: 'git',
                capabilities: {
                    readRevision: true,
                    writeCandidate: true,
                    changeRequests: true,
                    publicationReachability: true
                }
            })
        )
        const readOnly = control()
        source.registry.upsert(
            testSkillSource('read-only', {
                ...readOnly,
                capabilities: { ...readOnly.capabilities, writeCandidate: false }
            })
        )
        projects.assertCanManage.mockResolvedValue({ project })
        repositories.find.mockResolvedValue(
            ['github', 'gitea', 'custom-forge', 'zip', 'unloaded', 'unimplemented-git', 'read-only'].map(
                (provider) => ({
                    id: randomUUID(),
                    name: provider,
                    provider,
                    credentials: { token: 'must-not-return' },
                    options: { privateUrl: 'must-not-return' }
                })
            )
        )
        members.find.mockResolvedValue([
            { userId },
            { userId: reviewerId },
            { userId: ownerId },
            { userId: reviewerId }
        ])
        users.find.mockResolvedValue([
            { id: ownerId, firstName: 'Project', lastName: 'Owner', email: 'private' },
            { id: reviewerId, username: 'Reviewer', hash: 'private' }
        ])
        governance.skills.findOne.mockResolvedValue(null)
        governance.register.mockResolvedValue({ id: randomUUID(), name: 'Units' })
        commands.execute.mockResolvedValue({
            id: randomUUID(),
            hash: 'b'.repeat(64),
            count: 1,
            evaluatorId: reviewerId,
            revision: 3
        })
        service = new SkillManagementRuntimeService(
            governance as never,
            commands as never,
            projects as never,
            source.service,
            repositories as never,
            members as never,
            users as never
        )
        const registry = new DefaultRuntimeCapabilityRegistry()
        new RuntimeCapabilityProviderExplorer(
            { getProviders: () => [{ instance: service }] } as never,
            new Reflector(),
            registry
        ).onModuleInit()
        // A plugin copy resolves the existing string key, not a host constructor identity.
        api = registry.require(
            createRuntimeCapability<SkillEngineeringManagementApi>(SkillEngineeringManagementRuntimeCapability.id)
        )
    })
    afterEach(async () => {
        await source?.module.close()
        jest.restoreAllMocks()
    })

    it('discovers the existing management capability without adding engineering tools or another SDK key', () => {
        expect(api).toBe(service)
        expect('author' in api).toBe(false)
        expect('submit' in api).toBe(false)
    })
    it('lists fully capable registered sources by capability, including GitHub, Gitea and a new forge', async () => {
        const result = await api.registrationOptions(projectId)
        expect(result.repositories.map((item) => item.name)).toEqual(['github', 'gitea', 'custom-forge'])
        expect(result.repositories.every((item) => Object.keys(item).sort().join(',') === 'id,name')).toBe(true)
        expect(repositories.find).toHaveBeenCalledWith(
            expect.objectContaining({
                where: [
                    { tenantId, organizationId },
                    { tenantId, organizationId: IsNull() }
                ],
                select: { id: true, name: true, provider: true },
                loadEagerRelations: false
            })
        )
        expect(result).toMatchObject({ project: { id: projectId, name: project.name }, existingSkillId: null })
        expect(JSON.stringify(result)).not.toContain('must-not-return')
    })
    it('includes the independent owner, deduplicates members and queries only active human candidates without credentials', async () => {
        const result = await api.registrationOptions(projectId)
        expect(result.reviewers).toEqual([
            { id: ownerId, name: 'Project Owner' },
            { id: reviewerId, name: 'Reviewer' }
        ])
        expect(members.find).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { tenantId, organizationId, projectId, removedAt: IsNull() },
                select: { userId: true }
            })
        )
        expect(users.find).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { tenantId, id: In([ownerId, reviewerId]), type: UserType.USER, isActive: true },
                select: { id: true, firstName: true, lastName: true, username: true },
                loadEagerRelations: false
            })
        )
        expect(JSON.stringify(result)).not.toContain('private')
        expect(governance.skills.findOne).toHaveBeenCalledWith({
            where: { tenantId, organizationId, engineeringProjectId: projectId },
            select: { id: true }
        })
    })
    it('returns an existing skill binding and skips user lookup when no independent candidate exists', async () => {
        const id = randomUUID()
        governance.skills.findOne.mockResolvedValue({ id })
        projects.assertCanManage.mockResolvedValue({ project: { ...project, ownerId: userId } })
        members.find.mockResolvedValue([{ userId }])
        expect(await api.registrationOptions(projectId)).toMatchObject({ existingSkillId: id, reviewers: [] })
        expect(users.find).not.toHaveBeenCalled()
    })
    it('uses the current caller and scope on every invocation instead of capturing the first caller', async () => {
        await api.registrationOptions(projectId)
        const next = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
        actor = next
        user = { id: next.userId, type: UserType.USER, isActive: true }
        source.scope(next.tenantId, next.organizationId)
        await api.registrationOptions(projectId)
        expect(repositories.find).toHaveBeenLastCalledWith(
            expect.objectContaining({
                where: [
                    { tenantId: next.tenantId, organizationId: next.organizationId },
                    { tenantId: next.tenantId, organizationId: IsNull() }
                ]
            })
        )
        expect(users.find).toHaveBeenLastCalledWith(
            expect.objectContaining({ where: expect.objectContaining({ tenantId: next.tenantId }) })
        )
    })
    it('refreshes plugin capability availability instead of retaining a stale list', async () => {
        const initial = await api.registrationOptions(projectId)
        expect(initial.repositories.some((item) => item.name === 'gitea')).toBe(true)
        source.registry.upsert(testSkillSource('gitea'))
        expect((await api.registrationOptions(projectId)).repositories.some((item) => item.name === 'gitea')).toBe(
            false
        )
    })
    it('does not read directory or repository data before Project management authorization', async () => {
        projects.assertCanManage.mockRejectedValue(new Error('manager access revoked'))
        await expect(api.registrationOptions(projectId)).rejects.toThrow('manager access revoked')
        expect(repositories.find).not.toHaveBeenCalled()
        expect(members.find).not.toHaveBeenCalled()
        expect(users.find).not.toHaveBeenCalled()
        projects.assertCanManage.mockResolvedValue({ project: { ...project, projectTypeKey: 'business' } })
        await expect(api.registrationOptions(projectId)).rejects.toMatchObject({
            response: { code: 'skill_engineering_project_required' }
        })
        expect(repositories.find).not.toHaveBeenCalled()
    })
    it.each([{ type: UserType.COMMUNICATION }, { isActive: false }, { id: randomUUID() }, { type: undefined }])(
        'rejects a non-human, inactive or mismatched session (%j) on every management operation',
        async (override) => {
            user = { ...user, ...override }
            for (const run of [
                () => api.registrationOptions(projectId),
                () => api.register(registration()),
                () => api.freezeEvaluation(randomUUID(), suite())
            ])
                await expect(run()).rejects.toMatchObject({ response: { code: 'skill_management_human_required' } })
            expect(governance.register).not.toHaveBeenCalled()
            expect(commands.execute).not.toHaveBeenCalled()
        }
    )
    it('validates and normalizes registration at the plugin boundary, delegating live authorization and source checks', async () => {
        const input = registration()
        await api.register(input)
        expect(governance.register).toHaveBeenCalledWith({ ...input, name: 'Units', description: 'Convert lengths' })
        governance.register.mockRejectedValue(new Error('project access revoked'))
        await expect(api.register(input)).rejects.toThrow('project access revoked')
        governance.register.mockClear()
        for (const invalid of [
            { ...input, tenantId },
            { ...input, maintainerId: userId },
            { ...input, source: { ...input.source, commit: 'main' } }
        ])
            await expect(api.register(invalid as never)).rejects.toMatchObject({
                response: { code: 'skill_request_invalid' }
            })
        expect(governance.register).not.toHaveBeenCalled()
    })
    it('dispatches the existing freeze operation and returns only its public receipt', async () => {
        const skillId = randomUUID(),
            input = suite(),
            receipt = await api.freezeEvaluation(skillId, input)
        expect(commands.execute).toHaveBeenCalledWith(new FreezeSkillEvaluationSuiteCommand(skillId, input))
        expect(receipt).not.toHaveProperty('cases')
        commands.execute.mockRejectedValue(new Error('independent reviewer required'))
        await expect(api.freezeEvaluation(skillId, input)).rejects.toThrow('independent reviewer required')
        commands.execute.mockClear()
        for (const invalid of [
            { ...input, evaluatorId: userId },
            { ...input, hash: 'pre-approved' },
            { ...input, cases: [{ key: 'x', input: '{}', expected: 'invalid JSON' }] }
        ])
            await expect(api.freezeEvaluation(skillId, invalid as never)).rejects.toMatchObject({
                response: { code: 'skill_request_invalid' }
            })
        await expect(api.freezeEvaluation('invalid', input)).rejects.toMatchObject({
            response: { code: 'skill_request_invalid' }
        })
        expect(commands.execute).not.toHaveBeenCalled()
    })
})
