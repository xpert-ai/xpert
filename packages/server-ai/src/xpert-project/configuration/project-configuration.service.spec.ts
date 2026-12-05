import { ProjectConfigurationProviderRegistry, RequestContext } from '@xpert-ai/plugin-sdk'
import { Test } from '@nestjs/testing'
import { getRepositoryToken } from '@nestjs/typeorm'
import { ForbiddenException } from '@nestjs/common'
import { projectTaskConfigurationSchema } from '@xpert-ai/contracts'
import { ProjectConfigurationService } from './project-configuration.service'
import { XpertProjectConfiguration } from './project-configuration.entity'
import { XpertProjectAccessService } from '../services/project-access.service'
import { ProjectAccessRuntimeService } from '../services/project-access-runtime.service'
import { XpertProjectTypeService } from '../services/project-type.service'
import { ModelExecutionPolicyService } from '../../model-execution/execution-policy'
import { parseExecutionPolicy } from '../../model-execution/execution-policy'

async function setup(projectTypeKey = 'coding') {
    const project = {
        id: 'project',
        tenantId: 'tenant',
        organizationId: 'org',
        status: 'active',
        applicationKey: 'platform',
        projectTypeKey
    }
    let row: Pick<XpertProjectConfiguration, 'values' | 'revision' | 'pendingConfirmationId'> | null = null
    const repository = {
        findOneBy: jest.fn(async () => row),
        create: jest.fn((value) => value),
        update: jest.fn(async (_where, patch) => {
            if (row) Object.assign(row, patch)
        }),
        save: jest.fn(async (value) => {
            row = value
            return value
        }),
        manager: { transaction: jest.fn() }
    }
    const manager = { findOneOrFail: jest.fn(async () => project), getRepository: jest.fn(() => repository) }
    repository.manager.transaction.mockImplementation((work) => work(manager))
    const access = {
        assertCanRead: jest.fn(async () => ({ project, role: 'owner' })),
        assertCanManage: jest.fn(async () => ({ project, role: 'owner' }))
    }
    const runtimeAccess = { assertEdit: jest.fn(async () => project), assertHumanManageWithinTransaction: jest.fn() }
    const types = {
        resolve: jest.fn<Partial<Awaited<ReturnType<XpertProjectTypeService['resolve']>>>, []>(() =>
            projectTypeKey === 'general' ? {} : { configuration: { schema: projectTaskConfigurationSchema(7200) } }
        )
    }
    const provider = { form: jest.fn(), validate: jest.fn(async (_scope, input) => input.values), continue: jest.fn() }
    const providers = {
        get: jest.fn(() => provider),
        getSource: jest.fn(() => ({ kind: 'plugin', pluginName: 'test-plugin', scopeKey: 'scope' }))
    }
    const policies = { require: jest.fn(async () => parseExecutionPolicy({})) }
    const module = await Test.createTestingModule({
        providers: [
            ProjectConfigurationService,
            { provide: getRepositoryToken(XpertProjectConfiguration), useValue: repository },
            { provide: XpertProjectAccessService, useValue: access },
            { provide: ProjectAccessRuntimeService, useValue: runtimeAccess },
            { provide: XpertProjectTypeService, useValue: types },
            { provide: ModelExecutionPolicyService, useValue: policies },
            { provide: ProjectConfigurationProviderRegistry, useValue: providers }
        ]
    }).compile()
    return {
        service: module.get(ProjectConfigurationService),
        access,
        runtimeAccess,
        repository,
        manager,
        policies,
        types,
        provider,
        providers
    }
}

describe('Project configuration persistence', () => {
    it('reads defaults without creating a configuration row', async () => {
        const f = await setup()
        expect(await f.service.get('project')).toMatchObject({
            revision: 0,
            values: {},
            effectiveValues: { taskExecutionMaxDurationSeconds: 7200 },
            taskExecution: {
                defaultDurationSeconds: 43200,
                tenantMaxDurationSeconds: 43200,
                effectiveMaxDurationSeconds: 7200
            }
        })
        expect(f.repository.save).not.toHaveBeenCalled()
        expect(f.repository.findOneBy).toHaveBeenCalledWith({
            projectId: 'project',
            tenantId: 'tenant',
            organizationId: 'org'
        })
    })
    it('reports the tenant ceiling without rewriting the requested configuration', async () => {
        const f = await setup()
        f.policies.require.mockResolvedValue(
            parseExecutionPolicy({ limits: { ...parseExecutionPolicy({}).limits, maxDurationSeconds: 1800 } })
        )
        expect(await f.service.get('project')).toMatchObject({
            values: {},
            effectiveValues: { taskExecutionMaxDurationSeconds: 7200 },
            taskExecution: {
                configuredMaxDurationSeconds: 7200,
                tenantMaxDurationSeconds: 1800,
                effectiveMaxDurationSeconds: 1800
            }
        })
        expect(f.repository.save).not.toHaveBeenCalled()
    })
    it('saves only overrides, rejects stale revisions and resets to type defaults', async () => {
        const f = await setup()
        expect(
            await f.service.update('project', { revision: 0, values: { taskExecutionMaxDurationSeconds: 5400 } })
        ).toMatchObject({ revision: 1, taskExecution: { effectiveMaxDurationSeconds: 5400 } })
        await expect(f.service.update('project', { revision: 0, values: {} })).rejects.toThrow()
        expect(f.repository.save).toHaveBeenCalledTimes(1)
        expect(await f.service.update('project', { revision: 1, values: {} })).toMatchObject({
            revision: 2,
            values: {},
            taskExecution: { effectiveMaxDurationSeconds: 7200 }
        })
    })
    it('checks management access and schema before entering the write transaction', async () => {
        const f = await setup()
        await expect(f.service.update('project', { revision: 0, values: { injected: true } })).rejects.toThrow()
        expect(f.repository.manager.transaction).not.toHaveBeenCalled()
        f.access.assertCanManage.mockRejectedValue(new ForbiddenException())
        await expect(f.service.update('project', { revision: 0, values: {} })).rejects.toThrow()
        expect(f.repository.manager.transaction).not.toHaveBeenCalled()
    })
    it('revalidates lifecycle and manager access after acquiring the write lock', async () => {
        const f = await setup()
        f.runtimeAccess.assertHumanManageWithinTransaction.mockRejectedValue(new ForbiddenException())
        await expect(f.service.update('project', { revision: 0, values: {} })).rejects.toThrow()
        expect(f.repository.save).not.toHaveBeenCalled()
    })
    it('preserves an unconfigured general-project duration through receipt persistence', async () => {
        const f = await setup('general')
        const duration = await f.service.taskDuration('project', {
            tenantId: 'tenant',
            organizationId: 'org',
            userId: 'user'
        })
        expect(duration).toStrictEqual({
            projectType: { applicationKey: 'platform', projectTypeKey: 'general' },
            configurationRevision: 0
        })
        expect(JSON.parse(JSON.stringify({ executionBudget: { project: duration } }))).toStrictEqual({
            executionBudget: { project: duration }
        })
    })
    it('uses the persisted actor scope for execution and does not allow revoked access', async () => {
        const f = await setup(),
            actor = { tenantId: 'tenant', organizationId: 'org', userId: 'user' }
        expect(await f.service.taskDuration('project', actor)).toMatchObject({
            maxDurationSeconds: 7200,
            configurationRevision: 0
        })
        expect(f.runtimeAccess.assertEdit).toHaveBeenCalledWith({ actor, projectId: 'project' })
        f.runtimeAccess.assertEdit.mockRejectedValue(new ForbiddenException())
        await expect(f.service.taskDuration('project', actor)).rejects.toThrow()
    })
})

describe('Configuration confirmation continuation', () => {
    afterEach(() => jest.restoreAllMocks())
    it('keeps confirmation details private for read-only project members', async () => {
        const f = await setup()
        const { project } = await f.access.assertCanRead()
        f.access.assertCanRead.mockResolvedValue({ project, role: 'member' })
        f.types.resolve.mockReturnValue({
            configuration: { schema: projectTaskConfigurationSchema(), providerKey: 'test' }
        })
        await f.repository.save({
            revision: 1,
            values: {},
            pendingConfirmationId: 'b3389b5b-27fb-460e-b2b3-d3a737104ddf'
        })
        const view = await f.service.form('project', {})
        expect(view).toMatchObject({ canEdit: false, revision: 1, requests: [], options: {} })
        expect(view).not.toHaveProperty('pendingConfirmationId')
        expect(f.providers.get).not.toHaveBeenCalled()
    })

    it.each([0, 1])('resumes the same confirmation from revision %i without another write', async (retryRevision) => {
        const f = await setup()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue('tenant')
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue('user')
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue('org')
        f.types.resolve.mockReturnValue({
            pluginName: 'test-plugin',
            scopeKey: 'scope',
            configuration: { schema: projectTaskConfigurationSchema(), providerKey: 'test' }
        })
        const input = {
            revision: 0,
            values: { taskExecutionMaxDurationSeconds: 3600 },
            confirmationId: 'b3389b5b-27fb-460e-b2b3-d3a737104ddf'
        }
        f.provider.continue.mockRejectedValueOnce(Error('temporary failure'))
        await expect(f.service.update('project', input)).rejects.toThrow('temporary failure')
        expect(await f.repository.findOneBy()).toMatchObject({
            revision: 1,
            pendingConfirmationId: input.confirmationId
        })
        await expect(
            f.service.update('project', { ...input, confirmationId: 'b3389b5b-27fb-460e-b2b3-d3a737104dd0' })
        ).rejects.toThrow()
        expect(f.provider.continue).toHaveBeenCalledTimes(1)
        await f.service.update('project', { ...input, revision: retryRevision })
        expect(f.repository.save).toHaveBeenCalledTimes(1)
        expect(f.provider.continue).toHaveBeenCalledTimes(2)
        expect(await f.repository.findOneBy()).toMatchObject({ revision: 1, pendingConfirmationId: null })
        f.providers.getSource.mockReturnValue({ kind: 'plugin', pluginName: 'other-plugin', scopeKey: 'scope' })
        await expect(f.service.update('project', { revision: 1, values: {} })).rejects.toThrow()
        expect(f.repository.save).toHaveBeenCalledTimes(1)
    })
})
