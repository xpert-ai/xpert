// Frozen expectations are readable only by their independent evaluator. Runtime
// receives package bytes and one input; it never receives expected answers.
import { Injectable } from '@nestjs/common'
import { InjectRepository } from '@nestjs/typeorm'
import { CommandBus } from '@nestjs/cqrs'
import { Repository, type EntityManager } from 'typeorm'
import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod/v3'
import { ResolveExecutionIdentityCommand, runWithExecutionIdentity } from '@xpert-ai/server-core'
import { RequestContext, WORKSPACE_FILES_SOURCE } from '@xpert-ai/plugin-sdk'
import { skillEvaluationSuiteSchema } from '@xpert-ai/contracts'
import { WorkspaceFilesRuntimeCapabilityService } from '../../shared/runtime/workspace-files-runtime-capability.service'
import { SandboxJobRuntimeCapabilityService } from '../../sandbox/sandbox-job/sandbox-job-runtime-capability.service'
import { skillGovernanceError } from './skill-governance.errors'
import { XpertProjectAccessService } from '../../xpert-project/services/project-access.service'
import { SkillGovernanceService } from './skill-governance.service'
import { ManagedSkill, ManagedSkillEvaluationSuite } from './skill-governance.entities'
import { skillBytesHash, validateSkillPackageBytes, type SkillPackageBytes } from './package-snapshot'

const PLUGIN = '@xpert-ai/plugin-skill-engineering'
const ACTION = { pluginName: PLUGIN, action: 'skill_engineering.evaluate', actionVersion: '1.0.0' }
const outputSchema = z
    .object({ completed: z.boolean(), value: z.unknown().refine((value) => value !== undefined) })
    .strict()

@Injectable()
export class SkillEvaluationService {
    constructor(
        @InjectRepository(ManagedSkillEvaluationSuite) private readonly suites: Repository<ManagedSkillEvaluationSuite>,
        private readonly governance: SkillGovernanceService,
        private readonly commands: CommandBus,
        private readonly jobs: SandboxJobRuntimeCapabilityService,
        private readonly files: WorkspaceFilesRuntimeCapabilityService,
        private readonly projects: XpertProjectAccessService
    ) {}

    async find(skill: ManagedSkill, suiteId: string, manager?: EntityManager) {
        const row = await (manager?.getRepository(ManagedSkillEvaluationSuite) ?? this.suites).findOneBy({
            ...this.governance.scope(),
            id: suiteId,
            skillId: skill.id
        })
        if (!row || !skill.reviewerIds.includes(row.evaluatorId) || row.evaluatorId === skill.maintainerId)
            throw skillGovernanceError('skill_independent_evaluator_required')
        const parsed = skillEvaluationSuiteSchema.safeParse(row.specification)
        if (!parsed.success || parsed.data.requestId !== row.requestId)
            throw skillGovernanceError('skill_suite_changed')
        row.specification = parsed.data
        if (skillBytesHash(JSON.stringify(row.specification)) !== row.hash)
            throw skillGovernanceError('skill_suite_changed')
        return row
    }

    async evaluate(
        skill: ManagedSkill,
        suiteId: string,
        changeId: string,
        packages: { baseline?: SkillPackageBytes; candidate: SkillPackageBytes }
    ) {
        const suite = await this.find(skill, suiteId)
        const identity = await this.commands.execute(
            new ResolveExecutionIdentityCommand({
                kind: 'user',
                ...this.governance.scope(),
                userId: suite.evaluatorId
            })
        )
        return runWithExecutionIdentity(identity, async () => {
            const current = await this.governance.get(skill.id)
            await this.projects.assertCanUse(current.engineeringProjectId)
            await this.find(current, suiteId)
            const health = await this.jobs.getActionHealth(ACTION)
            if (!health.available) throw skillGovernanceError('skill_evaluator_unavailable')
            const scope = {
                ...this.governance.scope(),
                userId: RequestContext.currentUserId(),
                catalog: 'users' as const
            }
            const outcomes: Array<{ key: string; variant: 'baseline' | 'candidate'; passed: boolean; jobId: string }> =
                []
            for (const variant of ['baseline', 'candidate'] as const) {
                const bundle = packages[variant]
                if (!bundle) continue
                validateSkillPackageBytes(bundle)
                if (!bundle.files.has(suite.specification.entrypoint))
                    throw skillGovernanceError('skill_evaluator_entrypoint_missing')
                const bytes = Buffer.from(
                    JSON.stringify({
                        files: bundle.manifest.files.map((file) => ({
                            ...file,
                            base64: bundle.files.get(file.path)!.toString('base64')
                        }))
                    })
                )
                const digest = skillBytesHash(bytes)
                const folder = `skill-evaluations/${skill.id}/${digest}`
                const reference = {
                    ...scope,
                    source: WORKSPACE_FILES_SOURCE,
                    filePath: `${folder}/package.json`,
                    workspacePath: `${folder}/package.json`
                }
                let exists = false
                try {
                    const existing = await this.files.readBuffer(reference)
                    if (skillBytesHash(existing.buffer) !== digest)
                        throw skillGovernanceError('skill_evaluator_input_changed')
                    exists = true
                } catch (error) {
                    if (!error || typeof error !== 'object' || !('code' in error) || error.code !== 'ENOENT')
                        throw error
                }
                if (!exists)
                    await this.files.uploadBuffer({
                        ...scope,
                        buffer: bytes,
                        folder,
                        originalName: 'package.json',
                        fileName: 'package.json',
                        mimeType: 'application/json'
                    })
                for (const test of suite.specification.cases) {
                    const key = `skill-evaluation:${skillBytesHash(JSON.stringify([scope, skill.id, changeId, suite.hash, digest, variant, test.key]))}`
                    const result = await this.jobs.run({
                        ...ACTION,
                        idempotencyKey: key,
                        scope: {
                            ...this.governance.scope(),
                            userId: suite.evaluatorId,
                            pluginName: PLUGIN,
                            businessResourceType: 'skill_evaluation',
                            businessResourceId: changeId
                        },
                        payload: {
                            interpreter: suite.specification.interpreter,
                            entrypoint: suite.specification.entrypoint,
                            input: test.input
                        },
                        files: [{ reference, targetPath: 'package.json', size: bytes.length, sha256: digest }],
                        outputs: [
                            {
                                path: 'result.json',
                                originalName: 'result.json',
                                mimeType: 'application/json',
                                destination: {
                                    ...scope,
                                    folder: `skill-evaluations/${skill.id}/${changeId}/${variant}/${test.key}`
                                }
                            }
                        ],
                        timeoutMs: 25000
                    })
                    if (result.status !== 'succeeded') throw skillGovernanceError('skill_evaluator_output_missing')
                    const output = result.outputs.find((file) => file.path === 'result.json')
                    if (!output) throw skillGovernanceError('skill_evaluator_output_missing')
                    const read = await this.files.readBuffer(output.reference)
                    if (
                        read.buffer.length > 1024 * 1024 ||
                        read.buffer.length !== output.size ||
                        skillBytesHash(read.buffer) !== output.sha256
                    )
                        throw skillGovernanceError('skill_evaluator_output_changed')
                    const actual = parseOutput(read.buffer)
                    outcomes.push({
                        key: test.key,
                        variant,
                        passed: actual.completed && isDeepStrictEqual(actual.value, JSON.parse(test.expected)),
                        jobId: result.id
                    })
                }
            }
            return { suiteHash: suite.hash, suiteId: suite.id, outcomes }
        })
    }
}

function parseOutput(bytes: Buffer) {
    try {
        return outputSchema.parse(JSON.parse(bytes.toString('utf8')))
    } catch {
        throw skillGovernanceError('skill_evaluator_output_invalid')
    }
}
