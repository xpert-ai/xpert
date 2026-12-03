import { randomUUID } from 'node:crypto'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { UserType, SKILL_EVOLUTION_TARGET, type EvolutionChangeOperation } from '@xpert-ai/contracts'
import { SkillEvolutionProvider } from './skill-evolution.provider'
import { ManagedSkill, ManagedSkillSnapshot } from './skill-governance.entities'
import { CapabilityVersionEntity } from '../../agent-evolution/entities/evolution.entities'
import { assembleSkillPackage, type SkillPackageBytes } from './package-snapshot'
import { skillRecord } from './skill-governance.test-fixture'
import { initialStages } from '../../agent-evolution/changes/strategy.service'
import { Test } from '@nestjs/testing'
import { QueryBus } from '@nestjs/cqrs'
import { User, UserOrganization } from '@xpert-ai/server-core'
import { SkillParticipantsService } from './skill-participants.service'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillPipelineService } from './skill-pipeline.service'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { XpertProjectMembership } from '../../xpert-project/entities/project-membership.entity'

describe('skill Evolution target', () => {
    const scope = { tenantId: randomUUID(), organizationId: randomUUID() },
        reviewerId = randomUUID(),
        publisherId = randomUUID()
    let skill: ManagedSkill, snapshot: ManagedSkillSnapshot, final: ManagedSkillSnapshot, bundle: SkillPackageBytes
    let provider: SkillEvolutionProvider, operation: EvolutionChangeOperation
    const get = jest.fn(),
        findSuite = jest.fn(),
        evaluate = jest.fn(),
        access = { assertCanUse: jest.fn() }
    const git = { mergedSource: jest.fn(), publishedSource: jest.fn(), snapshot: jest.fn() },
        saveSnapshot = jest.fn()
    const requests = { find: jest.fn() },
        skills = { findOne: jest.fn(), update: jest.fn() }
    const versions = {
        findOneBy: jest.fn(),
        findOne: jest.fn(),
        create: jest.fn(),
        save: jest.fn(),
        manager: { transaction: jest.fn() }
    }
    const saved = new Map<string, CapabilityVersionEntity>()
    const artifact = (row: ManagedSkillSnapshot) => ({
        uri: `skill-snapshot:${row.id}`,
        hash: row.artifactHash,
        schemaVersion: '1',
        mediaType: 'application/json'
    })
    beforeEach(async () => {
        jest.resetAllMocks()
        saved.clear()
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(reviewerId)
        jest.spyOn(RequestContext, 'currentUser').mockReturnValue({ id: reviewerId, type: UserType.USER })
        skill = Object.assign(new ManagedSkill(), skillRecord(scope), {
            id: randomUUID(),
            publishedVersionId: null,
            evaluationSuiteId: randomUUID(),
            reviewerIds: [reviewerId, publisherId],
            changeRequest: null,
            pullRequest: null
        })
        skill.changeRequest = {
            provider: 'gitea',
            repositoryId: skill.repositoryId,
            externalId: '9',
            displayId: '#9',
            url: 'https://git.example/team/skills/pulls/9'
        }
        bundle = await assembleSkillPackage(skill.source, async (path) => ({
            executable: false,
            content: Buffer.from(
                path === '.skill-package.json'
                    ? JSON.stringify({ schemaVersion: 1, runtimeFiles: ['SKILL.md'] })
                    : '---\nname: fixture\ndescription: fixture\n---\nTest skill'
            )
        }))
        snapshot = Object.assign(new ManagedSkillSnapshot(), {
            id: randomUUID(),
            ...scope,
            skillId: skill.id,
            artifactHash: 'a'.repeat(64),
            manifest: bundle.manifest
        })
        final = Object.assign(new ManagedSkillSnapshot(), snapshot, { id: randomUUID(), artifactHash: 'b'.repeat(64) })
        skill.draftSnapshotId = snapshot.id
        get.mockResolvedValue(skill)
        requests.find.mockResolvedValue([])
        findSuite.mockResolvedValue({ id: skill.evaluationSuiteId, hash: 'c'.repeat(64) })
        evaluate.mockResolvedValue({
            suiteId: skill.evaluationSuiteId,
            suiteHash: 'c'.repeat(64),
            outcomes: [{ key: 'valid', variant: 'candidate', passed: true, jobId: 'job-1' }]
        })
        skills.findOne.mockResolvedValue(skill)
        skills.update.mockImplementation(async (_where, value) => Object.assign(skill, value))
        versions.findOneBy.mockImplementation(async ({ versionId }) => saved.get(versionId) ?? null)
        versions.findOne.mockResolvedValue(null)
        versions.create.mockImplementation((value) => Object.assign(new CapabilityVersionEntity(), value))
        versions.save.mockImplementation(async (row) => {
            saved.set(row.versionId, row)
            return row
        })
        versions.manager.transaction.mockImplementation(async (run) =>
            run({
                query: jest.fn(),
                getRepository: (entity: unknown) => {
                    if (entity === CapabilityVersionEntity) return versions
                    if (entity === ManagedSkill) return skills
                    if (entity === ManagedSkillSnapshot) return {}
                    throw new Error('Unexpected repository')
                }
            })
        )
        git.mergedSource.mockResolvedValue({ source: { ...skill.source, commit: 'd'.repeat(40) } })
        git.publishedSource.mockResolvedValue(skill.source)
        git.snapshot.mockResolvedValue(bundle)
        saveSnapshot.mockResolvedValue(final)
        const participantModule = await Test.createTestingModule({
            providers: [
                SkillParticipantsService,
                {
                    provide: SkillGovernanceService,
                    useValue: {
                        scope: () => scope,
                        skills: {
                            manager: {
                                findOneBy: async () => ({ ownerId: reviewerId, status: 'active' }),
                                find: async (entity: unknown) =>
                                    entity === User
                                        ? [reviewerId, publisherId].map((id) => ({
                                              id,
                                              isActive: true,
                                              type: UserType.USER
                                          }))
                                        : entity === UserOrganization
                                          ? [reviewerId, publisherId].map((userId) => ({ userId }))
                                          : entity === XpertProjectMembership
                                            ? [{ userId: publisherId }]
                                            : requests.find()
                            }
                        }
                    }
                },
                { provide: SkillPipelineService, useValue: {} },
                { provide: QueryBus, useValue: {} },
                { provide: XpertProjectAccessService, useValue: access }
            ]
        }).compile()
        provider = new SkillEvolutionProvider(
            {
                get,
                scope: () => scope,
                identity: () => ({ ...scope, userId: RequestContext.currentUserId() }),
                skills: { manager: requests },
                snapshot: jest.fn(async () => ({ row: snapshot, bundle })),
                artifact,
                saveSnapshot,
                fromArtifact: jest.fn(async () => ({ row: final, bundle }))
            } as never,
            access as never,
            { find: findSuite, evaluate } as never,
            git as never,
            versions as never,
            participantModule.get(SkillParticipantsService)
        )
        await participantModule.close()
        const definition = provider.descriptor.strategies[0]
        const changeId = `EVO-${randomUUID()}`
        operation = {
            context: {
                ...scope,
                targetId: SKILL_EVOLUTION_TARGET,
                scope: { type: 'organization', key: scope.organizationId },
                correlationId: changeId,
                actor: { actorId: reviewerId, actorType: 'human' }
            },
            change: {
                contractVersion: 3,
                targetId: SKILL_EVOLUTION_TARGET,
                changeId,
                requestId: randomUUID(),
                strategy: {
                    definition,
                    riskLevel: 'R1',
                    hash: 'strategy-hash',
                    providerKey: SKILL_EVOLUTION_TARGET,
                    providerVersion: '1.0.0'
                },
                sourceKind: 'business_evidence',
                learningEventIds: [],
                datasetSnapshotIds: {},
                stages: initialStages(definition),
                scope: { type: 'organization', key: scope.organizationId },
                baseline: { resourceId: skill.id, version: 'unpublished', hash: snapshot.artifactHash },
                candidateInput: {
                    skillId: skill.id,
                    snapshotId: snapshot.id,
                    baselineSnapshotId: snapshot.id,
                    suiteId: skill.evaluationSuiteId!,
                    revision: 1,
                    changeRequest: JSON.stringify(skill.changeRequest),
                    requestIds: []
                },
                evidence: [
                    {
                        kind: 'artifact',
                        subjectKey: skill.id,
                        uri: artifact(snapshot).uri,
                        version: skill.source.commit,
                        hash: snapshot.artifactHash
                    },
                    {
                        kind: 'evaluation',
                        subjectKey: skill.id,
                        uri: `skill-evaluation-suite:${skill.evaluationSuiteId}`,
                        version: '1',
                        hash: 'c'.repeat(64)
                    }
                ],
                evidenceHash: 'evidence-hash',
                status: 'testing',
                jobId: 'job',
                createdBy: skill.maintainerId,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            }
        }
    })
    afterEach(() => jest.restoreAllMocks())
    const approve = async () => {
        operation.change.candidate = await provider.prepare(operation)
        operation.change.evaluation = await provider.evaluate(operation)
        operation.change.status = 'approved'
        operation.change.approval = {
            approvalId: 'APR-1',
            candidateId: operation.change.changeId,
            candidateHash: snapshot.artifactHash,
            evaluationRunId: operation.change.evaluation.runId,
            strategyHash: 'strategy-hash',
            scope: operation.change.scope,
            decision: 'approved',
            actorId: reviewerId,
            actorRole: 'reviewer',
            reason: 'Passed independent evaluation',
            decidedAt: new Date().toISOString()
        }
    }

    it('prepares exact package differences and derives checks from independent sandbox outcomes', async () => {
        const candidate = await provider.prepare(operation)
        expect(candidate.artifact).toEqual(artifact(snapshot))
        expect(candidate.changes).toHaveLength(1)
        const result = await provider.evaluate(operation)
        expect(result).toMatchObject({
            candidateHash: snapshot.artifactHash,
            baselineHash: snapshot.artifactHash,
            evidenceHash: 'evidence-hash',
            passed: true
        })
        expect(result.checks[1]).toMatchObject({
            kind: 'business_result',
            origin: 'independent',
            evidenceRefs: ['sandbox-job:job-1'],
            blocking: true
        })
        expect(evaluate.mock.calls[0][3].baseline).toBeUndefined()
        evaluate.mockResolvedValueOnce({
            suiteId: skill.evaluationSuiteId,
            suiteHash: 'c'.repeat(64),
            outcomes: [{ key: 'valid', variant: 'candidate', passed: false, jobId: 'job-2' }]
        })
        expect((await provider.evaluate(operation)).passed).toBe(false)
    })

    it('rejects foreign scope, forged evidence and stale candidates before sandbox work', async () => {
        operation.context.organizationId = randomUUID()
        await expect(provider.evaluate(operation)).rejects.toMatchObject({
            response: { code: 'skill_evolution_scope_mismatch' }
        })
        operation.context.organizationId = scope.organizationId
        operation.change.evidence[0].subjectKey = randomUUID()
        await expect(provider.evaluate(operation)).rejects.toMatchObject({
            response: { code: 'skill_evolution_snapshot_mismatch' }
        })
        operation.change.evidence[0].subjectKey = skill.id
        skill.revision++
        await expect(provider.evaluate(operation)).rejects.toMatchObject({
            response: { code: 'skill_candidate_stale' }
        })
        expect(evaluate).not.toHaveBeenCalled()
    })

    it('does not report passing evidence if the suite changes while the sandbox runs', async () => {
        evaluate.mockImplementationOnce(async () => {
            skill.revision++
            return { suiteId: skill.evaluationSuiteId, suiteHash: 'c'.repeat(64), outcomes: [] }
        })
        await expect(provider.evaluate(operation)).rejects.toMatchObject({
            response: { code: 'skill_candidate_stale' }
        })
    })

    it('enforces independent human authority and separate review/publication assignments', async () => {
        requests.find.mockResolvedValue([
            {
                deliveryAttempts: [
                    {
                        id: randomUUID(),
                        bindingId: randomUUID(),
                        triage: { expectedRevision: 1, kind: 'skill_defect', summary: 'Fix' },
                        candidate: null,
                        changeId: operation.change.changeId,
                        responsibilities: { review: reviewerId, publication: publisherId }
                    }
                ]
            }
        ])
        await expect(provider.authorizeReview(operation)).resolves.toBeUndefined()
        await expect(provider.authorizePublication(operation)).rejects.toMatchObject({
            response: { code: 'skill_assigned_reviewer_required' }
        })
        operation.context.actor.actorId = publisherId
        jest.spyOn(RequestContext, 'currentUserId').mockReturnValue(publisherId)
        await expect(provider.authorizePublication(operation)).resolves.toBeUndefined()
        operation.change.createdBy = publisherId
        await expect(provider.authorizePublication(operation)).rejects.toMatchObject({
            response: { code: 'skill_independent_publication_required' }
        })
    })

    it.each(['gitea', 'github'])(
        'publishes a verified %s package once and replays its receipt',
        async (gitProvider) => {
            skill.changeRequest!.provider = gitProvider
            operation.change.candidateInput.changeRequest = JSON.stringify(skill.changeRequest)
            await approve()
            const receipt = await provider.publish(operation)
            expect(git.mergedSource).toHaveBeenCalledWith(
                snapshot.manifest.source,
                expect.objectContaining({ provider: gitProvider, externalId: '9' })
            )
            expect(receipt.resource.resourceId).toBe(`SKILL-${operation.change.changeId}`)
            expect(await provider.publish(operation)).toEqual(receipt)
            expect(versions.save).toHaveBeenCalledTimes(1)
            expect(git.snapshot).toHaveBeenCalledTimes(1)
            expect(skill).toMatchObject({
                changeRequest: null,
                revision: 2,
                publishedVersionId: receipt.resource.resourceId
            })
        }
    )

    it('retains historical numeric GitHub change inputs', async () => {
        skill.changeRequest = null
        skill.pullRequest = 9
        skill.pullRequestUrl = 'https://github.com/team/skills/pull/9'
        delete operation.change.candidateInput.changeRequest
        operation.change.candidateInput.pullRequest = 9
        await approve()
        await provider.publish(operation)
        expect(git.mergedSource).toHaveBeenCalledWith(
            snapshot.manifest.source,
            expect.objectContaining({ provider: 'github', externalId: '9' })
        )
    })

    it('rejects evaluation or approval evidence for a different candidate', async () => {
        await approve()
        operation.change.approval!.candidateHash = 'different-candidate'
        await expect(provider.publish(operation)).rejects.toMatchObject({
            response: { code: 'skill_approved_evaluation_required' }
        })
        operation.change.approval!.candidateHash = snapshot.artifactHash
        operation.change.evaluation!.datasetHash = 'different-suite'
        await expect(provider.publish(operation)).rejects.toMatchObject({
            response: { code: 'skill_approved_evaluation_required' }
        })
        expect(git.snapshot).not.toHaveBeenCalled()
    })

    it('rejects rejected approvals, changed merged bytes and edits during the Git read', async () => {
        await approve()
        operation.change.approval!.decision = 'rejected'
        await expect(provider.publish(operation)).rejects.toMatchObject({
            response: { code: 'skill_approved_evaluation_required' }
        })
        operation.change.approval!.decision = 'approved'
        git.snapshot.mockResolvedValueOnce({ ...bundle, manifest: { ...bundle.manifest, packageHash: 'changed' } })
        await expect(provider.publish(operation)).rejects.toMatchObject({
            response: { code: 'skill_merged_package_changed' }
        })
        git.snapshot.mockImplementationOnce(async () => {
            skill.revision++
            return bundle
        })
        await expect(provider.publish(operation)).rejects.toMatchObject({ response: { code: 'skill_candidate_stale' } })
        expect(versions.save).not.toHaveBeenCalled()
    })
})
