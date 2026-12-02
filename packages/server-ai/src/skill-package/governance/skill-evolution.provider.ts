// Evolution alone owns review/publication state. This provider owns skill bytes,
// independent domain checks, Git merge equivalence and explicit-adoption versions.
// Evaluation and publication never replace a Project's adopted runtime files.
import { t } from 'i18next'
import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { Repository } from 'typeorm'
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { UserType } from '@xpert-ai/contracts'
import { RequestContext } from '@xpert-ai/plugin-sdk'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { skillGovernanceError } from './skill-governance.errors'
import { skillEvolutionInputSchema, currentSkillChangeRequest } from './skill-evolution-input'
import { EvolutionTargetProviderStrategy } from '@xpert-ai/plugin-sdk'
import {
    evidenceDrivenStrategy,
    SKILL_EVOLUTION_TARGET,
    type CapabilityVersion,
    type EvolutionChangeOperation,
    type EvolutionChangeProvider,
    type EvolutionTargetProvider
} from '@xpert-ai/contracts'
import { CapabilityVersionEntity } from '../../agent-evolution/entities/evolution.entities'
import { SkillGovernanceService } from './skill-governance.service'
import { SkillEvaluationService } from './skill-evaluation.service'
import { SkillGitSourceService } from './skill-git-source.service'
import { ManagedSkill, ManagedSkillSnapshot, SkillImprovementRequest } from './skill-governance.entities'
import { deliveryAttempts } from './skill-delivery-preparation.service'

@Injectable()
@EvolutionTargetProviderStrategy(SKILL_EVOLUTION_TARGET)
export class SkillEvolutionProvider implements EvolutionTargetProvider, EvolutionChangeProvider {
    readonly descriptor = {
        targetId: SKILL_EVOLUTION_TARGET,
        targetType: 'skill_package',
        displayName: 'Managed skill package',
        providerKey: SKILL_EVOLUTION_TARGET,
        providerVersion: '1.0.0',
        artifactSchemaVersion: '1',
        supportedScopes: ['organization' as const],
        riskLevel: 'R1' as const,
        metricSetId: 'skills.package.v1',
        capabilities: {
            candidateBuild: true,
            replay: false,
            shadow: false,
            canary: false,
            install: false,
            rollback: false
        },
        status: 'active' as const,
        strategies: [
            evidenceDrivenStrategy({
                version: 'skills/1',
                effect: 'explicit_adoption',
                evidenceKinds: ['artifact', 'evaluation'],
                requiredChecks: [
                    { kind: 'package_integrity', origin: 'maintained', blocking: true },
                    { kind: 'business_result', origin: 'independent', blocking: true }
                ]
            })
        ]
    }
    readonly draftBuilder = this
    readonly checkEvaluator = this
    readonly versionPublisher = this
    readonly presenter = this
    constructor(
        private readonly governance: SkillGovernanceService,
        private readonly access: XpertProjectAccessService,
        private readonly evaluation: SkillEvaluationService,
        private readonly git: SkillGitSourceService,
        @InjectRepository(CapabilityVersionEntity) private readonly versions: Repository<CapabilityVersionEntity>
    ) {}

    private async resolve(operation: EvolutionChangeOperation) {
        const scope = this.governance.scope()
        if (
            operation.context.tenantId !== scope.tenantId ||
            operation.context.organizationId !== scope.organizationId ||
            operation.context.targetId !== SKILL_EVOLUTION_TARGET ||
            operation.change.targetId !== SKILL_EVOLUTION_TARGET ||
            operation.change.scope.type !== 'organization' ||
            operation.change.scope.key !== scope.organizationId
        )
            throw skillGovernanceError('skill_evolution_scope_mismatch')
        const input = skillEvolutionInputSchema.parse(operation.change.candidateInput)
        const skill = await this.governance.get(input.skillId)
        const snapshot = await this.governance.snapshot(skill.id, input.snapshotId)
        const baseline = await this.governance.snapshot(skill.id, input.baselineSnapshotId)
        const suite = await this.evaluation.find(skill, input.suiteId)
        const evidence = operation.change.evidence
        if (
            baseline.row.artifactHash !== operation.change.baseline.hash ||
            evidence.length !== 2 ||
            evidence[0].kind !== 'artifact' ||
            evidence[0].subjectKey !== skill.id ||
            evidence[0].version !== snapshot.row.manifest.source.commit ||
            evidence[1].kind !== 'evaluation' ||
            evidence[1].subjectKey !== skill.id ||
            evidence[1].version !== '1' ||
            evidence[0].uri !== `skill-snapshot:${snapshot.row.id}` ||
            evidence[0].hash !== snapshot.row.artifactHash ||
            evidence[1].uri !== `skill-evaluation-suite:${suite.id}` ||
            evidence[1].hash !== suite.hash ||
            (operation.change.candidate &&
                (operation.change.candidate.artifact.hash !== snapshot.row.artifactHash ||
                    operation.change.candidate.artifact.uri !== `skill-snapshot:${snapshot.row.id}`))
        )
            throw skillGovernanceError('skill_evolution_snapshot_mismatch')
        return { skill, input, snapshot, baseline, suite }
    }
    async prepare(operation: EvolutionChangeOperation) {
        const { skill, snapshot, baseline } = await this.resolve(operation)
        if (!(await this.validateCurrent(operation)).valid) throw skillGovernanceError('skill_candidate_stale')
        return {
            artifact: this.governance.artifact(snapshot.row),
            baseline: operation.change.baseline,
            summary: skill.name,
            warnings: [],
            changes: [
                ...new Set([...snapshot.row.manifest.files, ...baseline.row.manifest.files].map((file) => file.path))
            ]
                .sort()
                .flatMap((path) => {
                    const before =
                        operation.change.baseline.version === 'unpublished'
                            ? undefined
                            : baseline.row.manifest.files.find((file) => file.path === path)
                    const after = snapshot.row.manifest.files.find((file) => file.path === path)
                    return before?.sha256 === after?.sha256 && before?.executable === after?.executable
                        ? []
                        : [
                              {
                                  path,
                                  operation: after ? 'write' : 'delete',
                                  summary: t('server-ai:SkillEvaluation.FileChanged', {
                                      defaultValue: 'Runtime file changed'
                                  }),
                                  before: before?.sha256,
                                  after: after?.sha256 ?? 'removed'
                              }
                          ]
                })
        }
    }
    async evaluate(operation: EvolutionChangeOperation) {
        const { skill, input, snapshot, baseline } = await this.resolve(operation)
        if (!(await this.validateCurrent(operation)).valid) throw skillGovernanceError('skill_candidate_stale')
        const result = await this.evaluation.evaluate(skill, input.suiteId, operation.change.changeId, {
            baseline: operation.change.baseline.version === 'unpublished' ? undefined : baseline.bundle,
            candidate: snapshot.bundle
        })
        if (!(await this.validateCurrent(operation)).valid) throw skillGovernanceError('skill_candidate_stale')
        const checks = [
            {
                checkId: 'package',
                title: t('server-ai:SkillEvaluation.CompletePackage', { defaultValue: 'Complete immutable package' }),
                kind: 'package_integrity',
                origin: 'maintained',
                passed: true,
                blocking: true,
                details: t('server-ai:SkillEvaluation.IntegrityChecked', {
                    defaultValue: 'Runtime allowlist and file digests verified.'
                }),
                evidenceRefs: [this.governance.artifact(snapshot.row).uri]
            },
            ...result.outcomes
                .filter((item) => item.variant === 'candidate')
                .map((item) => ({
                    checkId: `business:${item.key}`,
                    title: item.key,
                    kind: 'business_result',
                    origin: 'independent',
                    passed: item.passed,
                    blocking: true,
                    details: t('server-ai:SkillEvaluation.Comparison', {
                        defaultValue: 'Candidate: {{candidate}}; baseline: {{baseline}}',
                        candidate: verdict(item.passed),
                        baseline:
                            operation.change.baseline.version === 'unpublished'
                                ? t('server-ai:SkillEvaluation.NoBaseline', {
                                      defaultValue: 'not available (first publication)'
                                  })
                                : verdict(
                                      !!result.outcomes.find(
                                          (prior) => prior.variant === 'baseline' && prior.key === item.key
                                      )?.passed
                                  )
                    }),
                    evidenceRefs: result.outcomes
                        .filter((test) => test.key === item.key)
                        .map((test) => `sandbox-job:${test.jobId}`)
                }))
        ]
        return {
            runId: `SKILL-EVAL-${randomUUID()}`,
            candidateHash: snapshot.row.artifactHash,
            baselineHash: baseline.row.artifactHash,
            evidenceHash: operation.change.evidenceHash,
            datasetVersion: result.suiteId,
            datasetHash: result.suiteHash,
            checks,
            readiness: [],
            passed: checks.every((check) => check.passed),
            completedAt: new Date().toISOString()
        }
    }
    async validateCurrent(operation: EvolutionChangeOperation) {
        const { skill, input } = await this.resolve(operation)
        const valid =
            skill.revision === input.revision &&
            skill.draftSnapshotId === input.snapshotId &&
            skill.evaluationSuiteId === input.suiteId &&
            (input.changeRequest === undefined
                ? (skill.pullRequest ?? 0) === input.pullRequest
                : isDeepStrictEqual(currentSkillChangeRequest(skill), input.changeRequest)) &&
            (skill.publishedVersionId ?? skill.id) === operation.change.baseline.resourceId
        return {
            valid,
            reasons: valid
                ? []
                : [
                      t('server-ai:Error.skill_candidate_stale', {
                          defaultValue: 'The skill candidate or baseline changed after submission.'
                      })
                  ]
        }
    }
    authorizeReview(operation: EvolutionChangeOperation) {
        return this.authorize(operation, 'review')
    }
    authorizePublication(operation: EvolutionChangeOperation) {
        return this.authorize(operation, 'publication')
    }
    private async authorize(operation: EvolutionChangeOperation, stage: 'review' | 'publication') {
        const { skill } = await this.resolve(operation)
        const actor = operation.context.actor
        await this.access.assertCanUse(skill.engineeringProjectId)
        if (
            actor.actorType !== 'human' ||
            actor.actorId !== this.governance.identity().userId ||
            RequestContext.currentUser()?.type !== UserType.USER ||
            !skill.reviewerIds.includes(actor.actorId) ||
            actor.actorId === operation.change.createdBy ||
            actor.actorId === skill.maintainerId
        )
            throw skillGovernanceError('skill_independent_publication_required')
        const requests = await this.governance.skills.manager.find(SkillImprovementRequest, {
            where: { ...this.governance.scope(), skillId: skill.id, changeId: operation.change.changeId }
        })
        for (const request of requests) {
            const attempt = deliveryAttempts(request).find((item) => item.changeId === operation.change.changeId)
            const assigned = attempt?.responsibilities?.[stage]
            if (assigned && assigned !== actor.actorId) throw skillGovernanceError('skill_assigned_reviewer_required')
        }
    }
    async publish(operation: EvolutionChangeOperation) {
        await this.authorizePublication(operation)
        const { skill, input, snapshot, suite } = await this.resolve(operation)
        const { change } = operation
        if (
            change.approval?.decision !== 'approved' ||
            !change.evaluation?.passed ||
            !change.candidate ||
            change.approval.candidateId !== change.changeId ||
            change.approval.candidateHash !== snapshot.row.artifactHash ||
            change.approval.evaluationRunId !== change.evaluation.runId ||
            change.approval.strategyHash !== change.strategy.hash ||
            change.evaluation.candidateHash !== snapshot.row.artifactHash ||
            change.evaluation.baselineHash !== change.baseline.hash ||
            change.evaluation.evidenceHash !== change.evidenceHash ||
            change.evaluation.datasetHash !== suite.hash
        )
            throw skillGovernanceError('skill_approved_evaluation_required')
        const versionId = `SKILL-${change.changeId}`
        let version = await this.versions.findOneBy({
            ...this.governance.scope(),
            targetId: SKILL_EVOLUTION_TARGET,
            versionId
        })
        if (!version) {
            if (!(await this.validateCurrent(operation)).valid) throw skillGovernanceError('skill_candidate_stale')
            const changeRequest =
                input.changeRequest === undefined ? currentSkillChangeRequest(skill) : input.changeRequest
            const finalSource = changeRequest
                ? (await this.git.mergedSource(snapshot.row.manifest.source, changeRequest)).source
                : await this.git.publishedSource(snapshot.row.manifest.source)
            const merged = await this.git.snapshot(finalSource)
            if (merged.manifest.packageHash !== snapshot.row.manifest.packageHash)
                throw skillGovernanceError('skill_merged_package_changed')
            version = await this.versions.manager.transaction(async (manager) => {
                const scope = this.governance.scope()
                // The existing version sequence is shared by this target across all skills.
                await manager.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
                    `skills-publication:${scope.tenantId}:${scope.organizationId}`
                ])
                const rows = manager.getRepository(CapabilityVersionEntity)
                const existing = await rows.findOneBy({ ...scope, versionId })
                if (existing) return existing
                const skills = manager.getRepository(ManagedSkill)
                const current = await skills.findOne({
                    where: { ...scope, id: skill.id },
                    lock: { mode: 'pessimistic_write' }
                })
                if (
                    !current ||
                    !current.reviewerIds.includes(operation.context.actor.actorId) ||
                    current.maintainerId === operation.context.actor.actorId ||
                    current.revision !== input.revision ||
                    (current.publishedVersionId ?? current.id) !== change.baseline.resourceId
                )
                    throw skillGovernanceError('skill_candidate_stale')
                await this.access.assertCanUse(current.engineeringProjectId)
                const final = await this.governance.saveSnapshot(
                    skill.id,
                    merged,
                    manager.getRepository(ManagedSkillSnapshot)
                )
                const latest = await rows.findOne({
                    where: { ...scope, targetId: SKILL_EVOLUTION_TARGET },
                    order: { sequence: 'DESC' }
                })
                const sequence = (latest?.sequence ?? 0) + 1
                const value: CapabilityVersion = {
                    versionId,
                    targetId: SKILL_EVOLUTION_TARGET,
                    sequence,
                    semanticVersion: String(sequence),
                    artifact: this.governance.artifact(final),
                    providerKey: SKILL_EVOLUTION_TARGET,
                    providerVersion: '1.0.0',
                    dependencyVersionIds: [],
                    sourceCandidateId: change.changeId,
                    createdAt: new Date().toISOString(),
                    createdBy: operation.context.actor.actorId
                }
                const saved = await rows.save(
                    rows.create({
                        ...scope,
                        versionId,
                        targetId: SKILL_EVOLUTION_TARGET,
                        sequence,
                        artifactHash: value.artifact.hash,
                        sourceCandidateId: change.changeId,
                        value
                    })
                )
                await skills.update(
                    { ...scope, id: skill.id },
                    {
                        publishedVersionId: versionId,
                        source: finalSource,
                        draftSnapshotId: final.id,
                        changeRequest: null,
                        pullRequest: null,
                        pullRequestUrl: null,
                        revision: current.revision + 1
                    }
                )
                return saved
            })
        }
        const published = await this.governance.fromArtifact(skill.id, version.value.artifact)
        if (
            published.row.manifest.packageHash !== snapshot.row.manifest.packageHash ||
            version.sourceCandidateId !== change.changeId
        )
            throw skillGovernanceError('skill_publication_receipt_mismatch')
        return {
            receiptId: `SKILL-RECEIPT-${change.changeId}`,
            changeId: change.changeId,
            candidateHash: change.candidate.artifact.hash,
            approvalId: change.approval.approvalId,
            resource: { resourceId: versionId, version: version.value.semanticVersion, hash: version.artifactHash },
            completedAt: version.value.createdAt
        }
    }
    async describe(operation: EvolutionChangeOperation) {
        const { skill } = await this.resolve(operation)
        return {
            title: skill.name,
            resourceLabel: t('server-ai:SkillEvaluation.Package', { defaultValue: 'Skill package' }),
            metrics: [],
            publication: {
                approvalAction: 'separate' as const,
                guidance: {
                    en_US: 'Approve the evaluated candidate, merge its Git pull request, then publish. Publication verifies that the merged package exactly matches the evaluated files.',
                    zh_Hans:
                        '先批准已评测候选，再合并对应 Git PR，最后发布。发布时会核对合并后的完整技能包是否与评测版本一致。'
                }
            },
            effect: {
                status: operation.change.receipt ? ('partial' as const) : ('pending' as const),
                label: { en_US: 'Explicit Project adoption', zh_Hans: '项目显式采用' },
                description: {
                    en_US: 'Publication does not change existing Project bindings.',
                    zh_Hans: '发布后由项目负责人选择采用版本。'
                }
            }
        }
    }
}

function verdict(passed: boolean) {
    return passed
        ? t('server-ai:SkillEvaluation.Passed', { defaultValue: 'pass' })
        : t('server-ai:SkillEvaluation.Failed', { defaultValue: 'fail' })
}
