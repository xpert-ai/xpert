import { ForbiddenException } from '@nestjs/common'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { SKILL_ENGINEERING_PROJECT_TYPE, type RegisterManagedSkill } from '@xpert-ai/contracts'
import { randomUUID } from 'node:crypto'
import { In, IsNull } from 'typeorm'
import { SkillGovernanceService } from './skill-governance.service'
import { ManagedSkill, ManagedSkillSnapshot } from './skill-governance.entities'
import { assembleSkillPackage, type SkillPackageBytes } from './package-snapshot'
import { XpertProject } from '../../xpert-project/entities/project.entity'
import { XpertProjectMembership } from '../../xpert-project/entities/project-membership.entity'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { noAssistantPrincipal } from '../../xpert/assistant-principal/testing/no-assistant-principal.fixture'

describe('managed skill registration and authorized snapshots', () => {
    const tenantId = randomUUID(),
        organizationId = randomUUID(),
        actorId = randomUUID(),
        reviewerId = randomUUID()
    const scope = { tenantId, organizationId },
        projectId = randomUUID(),
        repositoryId = randomUUID()
    const source = { repositoryId, commit: 'a'.repeat(40), skillPath: 'skills/example' }
    const input = (): RegisterManagedSkill => ({
        engineeringProjectId: projectId,
        source,
        name: 'Example',
        description: 'Example skill',
        reviewerIds: [reviewerId]
    })
    let service: SkillGovernanceService,
        bundle: SkillPackageBytes,
        project: XpertProject,
        role: 'manager' | 'editor' | 'member' | null
    const skills = {
        findOneBy: jest.fn(),
        findAndCount: jest.fn(),
        create: jest.fn(),
        save: jest.fn(),
        update: jest.fn(),
        manager: { transaction: jest.fn() }
    }
    const snapshots = { findOneBy: jest.fn(), create: jest.fn(), save: jest.fn() }
    const members = { find: jest.fn(), findOne: jest.fn() }
    const projects = { findOne: jest.fn() }
    const git = { snapshot: jest.fn() },
        files = { put: jest.fn(), get: jest.fn() },
        catalog = { listReadable: jest.fn() }
    const skill = () =>
        Object.assign(new ManagedSkill(), {
            ...scope,
            id: randomUUID(),
            engineeringProjectId: projectId,
            repositoryId,
            skillPath: source.skillPath,
            source,
            name: 'Example',
            description: 'Example skill',
            maintainerId: actorId,
            reviewerIds: [reviewerId],
            revision: 1,
            publishedVersionId: null,
            draftSnapshotId: null,
            changeRequest: null,
            pullRequestUrl: null
        })

    beforeEach(async () => {
        jest.resetAllMocks()
        jest.spyOn(RequestContext, 'currentTenantId').mockReturnValue(tenantId)
        jest.spyOn(RequestContext, 'getOrganizationId').mockReturnValue(organizationId)
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(actorId)
        role = 'manager'
        project = Object.assign(new XpertProject(), {
            ...scope,
            id: projectId,
            ownerId: randomUUID(),
            status: 'active',
            ...SKILL_ENGINEERING_PROJECT_TYPE
        })
        projects.findOne.mockImplementation(async ({ where }) =>
            where.id === projectId && where.tenantId === tenantId && where.organizationId === organizationId
                ? project
                : null
        )
        members.findOne.mockImplementation(async () => (role ? { role } : null))
        members.find.mockResolvedValue([{ userId: reviewerId }])
        const access = new XpertProjectAccessService(
            projects as never,
            members as never,
            {} as never,
            noAssistantPrincipal
        )
        bundle = await assembleSkillPackage(source, async (path) => ({
            content: Buffer.from(
                path === '.skill-package.json'
                    ? JSON.stringify({ schemaVersion: 1, runtimeFiles: ['SKILL.md'] })
                    : '---\nname: Example\ndescription: Example\n---\nInstructions'
            ),
            executable: false
        }))
        git.snapshot.mockResolvedValue(bundle)
        files.put.mockResolvedValue('b'.repeat(64))
        files.get.mockResolvedValue(bundle)
        skills.findOneBy.mockResolvedValue(null)
        skills.create.mockImplementation((value) => Object.assign(new ManagedSkill(), { id: randomUUID() }, value))
        skills.save.mockImplementation(async (value) => value)
        snapshots.findOneBy.mockResolvedValue(null)
        snapshots.create.mockImplementation((value) =>
            Object.assign(new ManagedSkillSnapshot(), { id: randomUUID() }, value)
        )
        snapshots.save.mockImplementation(async (value) => value)
        const manager = {
            getRepository: (entity: unknown) => {
                if (entity === ManagedSkill) return skills
                if (entity === ManagedSkillSnapshot) return snapshots
                if (entity === XpertProjectMembership) return members
                if (entity === XpertProject) return projects
                throw new Error('Unexpected repository')
            }
        }
        skills.manager.transaction.mockImplementation(async (action) => action(manager))
        catalog.listReadable.mockResolvedValue([{ projectId }])
        skills.findAndCount.mockResolvedValue([[], 0])
        service = new SkillGovernanceService(
            skills as never,
            snapshots as never,
            members as never,
            access,
            catalog as never,
            git as never,
            files as never
        )
    })
    afterEach(() => jest.restoreAllMocks())

    it('registers an exact provider snapshot without publishing or adopting it', async () => {
        const result = await service.register({ ...input(), reviewerIds: [reviewerId, reviewerId] })
        expect(result).toMatchObject({
            revision: 1,
            source,
            maintainerId: actorId,
            publishedVersionId: null,
            changeRequest: null
        })
        expect(git.snapshot).toHaveBeenCalledWith(source)
        expect(files.put).toHaveBeenCalledWith(bundle)
        expect(skills.save.mock.calls[0][0].reviewerIds).toEqual([reviewerId])
        expect(skills.update).toHaveBeenCalledWith({ ...scope, id: result.id }, { draftSnapshotId: expect.any(String) })
        expect(projects.findOne).toHaveBeenCalledWith({
            where: { ...scope, id: projectId },
            lock: { mode: 'pessimistic_write' }
        })
        expect(members.find).toHaveBeenCalledWith({
            where: { ...scope, projectId, userId: In([reviewerId]), removedAt: IsNull() }
        })
    })

    it.each(['editor', 'member', null] as const)(
        'requires Project management permission for role=%s',
        async (value) => {
            role = value
            await expect(service.register(input())).rejects.toBeInstanceOf(ForbiddenException)
            expect(git.snapshot).not.toHaveBeenCalled()
        }
    )

    it('allows the Project owner and refuses an archived Project', async () => {
        role = null
        project.ownerId = actorId
        await expect(service.register(input())).resolves.toMatchObject({ revision: 1 })
        project.status = 'archived'
        await expect(service.register(input())).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('rejects a business Project without changing its type', async () => {
        project.projectTypeKey = 'business'
        await expect(service.register(input())).rejects.toMatchObject({
            response: { code: 'skill_engineering_project_required' }
        })
        expect(project.projectTypeKey).toBe('business')
        expect(git.snapshot).not.toHaveBeenCalled()
    })

    it('requires independent reviewers and current membership', async () => {
        await expect(service.register({ ...input(), reviewerIds: [actorId] })).rejects.toMatchObject({
            response: { code: 'skill_independent_reviewer_required' }
        })
        members.find.mockResolvedValue([])
        await expect(service.register(input())).rejects.toMatchObject({
            response: { code: 'skill_reviewer_project_membership_required' }
        })
        project.ownerId = reviewerId
        await expect(service.register(input())).resolves.toMatchObject({ revision: 1 })
    })

    it('revalidates management permission and reviewer membership after fetching Git', async () => {
        git.snapshot.mockImplementationOnce(async () => {
            role = null
            return bundle
        })
        await expect(service.register(input())).rejects.toBeInstanceOf(ForbiddenException)
        expect(skills.save).not.toHaveBeenCalled()
        role = 'manager'
        git.snapshot.mockImplementationOnce(async () => {
            members.find.mockResolvedValue([])
            return bundle
        })
        await expect(service.register(input())).rejects.toMatchObject({
            response: { code: 'skill_reviewer_project_membership_required' }
        })
        expect(skills.save).not.toHaveBeenCalled()
    })

    it('returns the existing binding on retry without fetching Git or resetting state', async () => {
        const existing = skill()
        existing.revision = 5
        existing.publishedVersionId = 'release-1'
        skills.findOneBy.mockResolvedValue(existing)
        expect(await service.register(input())).toMatchObject({
            id: existing.id,
            revision: 5,
            publishedVersionId: 'release-1'
        })
        expect(git.snapshot).not.toHaveBeenCalled()
        expect(skills.update).not.toHaveBeenCalled()
        await expect(
            service.register({ ...input(), source: { ...source, skillPath: 'different' } })
        ).rejects.toMatchObject({ response: { code: 'skill_project_already_bound' } })
    })

    it('checks the locked Project type again before persisting registration', async () => {
        projects.findOne.mockImplementation(async (options) =>
            options.lock ? { ...project, projectTypeKey: 'business' } : project
        )
        await expect(service.register(input())).rejects.toMatchObject({
            response: { code: 'skill_engineering_project_required' }
        })
        expect(skills.save).not.toHaveBeenCalled()
    })

    it('rechecks registration under the Project lock and reports repository identity conflicts', async () => {
        skills.findOneBy.mockResolvedValueOnce(null).mockResolvedValueOnce(skill())
        await service.register(input())
        expect(skills.save).not.toHaveBeenCalled()
        skills.findOneBy.mockResolvedValue(null)
        skills.save.mockRejectedValueOnce(Object.assign(new Error('unique violation'), { code: '23505' }))
        await expect(service.register(input())).rejects.toMatchObject({
            response: { code: 'skill_project_already_bound' }
        })
    })

    it('reapplies membership and tenant/organization boundaries for reads', async () => {
        const existing = skill()
        skills.findOneBy.mockResolvedValue(existing)
        role = 'member'
        await expect(service.get(existing.id)).resolves.toBe(existing)
        role = null
        await expect(service.get(existing.id)).rejects.toBeInstanceOf(ForbiddenException)
        role = 'manager'
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue(randomUUID())
        await expect(service.get(existing.id)).rejects.toBeInstanceOf(ForbiddenException)
        expect(skills.findOneBy).toHaveBeenLastCalledWith({
            tenantId,
            organizationId: RequestContext.getOrganizationId(),
            id: existing.id
        })
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue(organizationId)
        jest.mocked(RequestContext.currentTenantId).mockReturnValue(randomUUID())
        await expect(service.get(existing.id)).rejects.toBeInstanceOf(ForbiddenException)
    })

    it('does not query the catalog when no Project is readable', async () => {
        catalog.listReadable.mockResolvedValue([])
        expect(await service.catalog({ page: 1, pageSize: 20, search: '' })).toEqual({
            items: [],
            total: 0,
            page: 1,
            pageSize: 20
        })
        expect(skills.findAndCount).not.toHaveBeenCalled()
    })

    it('filters and paginates the catalog within the currently readable Projects', async () => {
        skills.findAndCount.mockResolvedValue([[skill()], 1])
        const result = await service.catalog({ page: 2, pageSize: 10, search: 'Example' })
        expect(result.total).toBe(1)
        const query = skills.findAndCount.mock.calls[0][0]
        expect(query).toMatchObject({ take: 10, skip: 10 })
        expect(query.where).toHaveLength(2)
        for (const filter of query.where)
            expect(filter).toMatchObject({ ...scope, engineeringProjectId: In([projectId]) })
    })

    it('uses host identity and rejects a missing organization', async () => {
        jest.mocked(RequestContext.getOrganizationId).mockReturnValue(undefined)
        await expect(service.register(input())).rejects.toMatchObject({
            response: { code: 'skill_governance_identity_required' }
        })
        expect(git.snapshot).not.toHaveBeenCalled()
    })

    it('verifies snapshot provenance, bytes and artifact identity before returning it', async () => {
        const existing = skill(),
            row = Object.assign(new ManagedSkillSnapshot(), {
                ...scope,
                id: randomUUID(),
                skillId: existing.id,
                artifactHash: 'b'.repeat(64),
                manifest: bundle.manifest
            })
        skills.findOneBy.mockResolvedValue(existing)
        snapshots.findOneBy.mockResolvedValue(row)
        expect((await service.fromArtifact(existing.id, service.artifact(row))).bundle).toEqual(bundle)
        await expect(
            service.fromArtifact(existing.id, { ...service.artifact(row), hash: 'c'.repeat(64) })
        ).rejects.toMatchObject({ response: { code: 'skill_snapshot_manifest_mismatch' } })
        await expect(
            service.fromArtifact(existing.id, { ...service.artifact(row), uri: 'file:///private/example' })
        ).rejects.toMatchObject({ response: { code: 'skill_snapshot_reference_invalid' } })
        snapshots.findOneBy.mockResolvedValue({ ...row, manifest: { ...row.manifest, packageHash: 'c'.repeat(64) } })
        await expect(service.snapshot(existing.id, row.id)).rejects.toMatchObject({
            response: { code: 'skill_snapshot_manifest_mismatch' }
        })
        role = null
        files.get.mockClear()
        await expect(service.snapshot(existing.id, row.id)).rejects.toBeInstanceOf(ForbiddenException)
        expect(files.get).not.toHaveBeenCalled()
    })

    it('deduplicates a snapshot only within its owning skill', async () => {
        const row = Object.assign(new ManagedSkillSnapshot(), { id: randomUUID(), skillId: randomUUID() })
        snapshots.findOneBy.mockResolvedValue(row)
        expect(await service.saveSnapshot(row.skillId, bundle)).toBe(row)
        await expect(service.saveSnapshot(randomUUID(), bundle)).rejects.toMatchObject({
            response: { code: 'skill_snapshot_identity_conflict' }
        })
        expect(snapshots.save).not.toHaveBeenCalled()
    })
})
