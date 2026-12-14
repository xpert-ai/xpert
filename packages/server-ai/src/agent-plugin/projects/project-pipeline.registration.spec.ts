import { AgentPipelineTemplateResources } from '../pipeline-templates/template-resources.service'
import { MODULE_METADATA } from '@nestjs/common/constants'
import { DiscoveryModule } from '@nestjs/core'
import { CommandBus, QueryBus } from '@nestjs/cqrs'
import { Test, type TestingModule } from '@nestjs/testing'
import { randomUUID } from 'node:crypto'
import { AGENT_PROJECT_ADAPTERS as refs } from '@xpert-ai/contracts'
import {
    ProjectPipelineContributionRegistry,
    ProjectPipelineRuntimeAdapterRegistry,
    StrategyBus
} from '@xpert-ai/plugin-sdk'
import { ArtifactsModule } from '../../artifacts/artifacts.module'
import { ArtifactsService } from '../../artifacts/artifacts.service'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { ProjectPipelineBuiltinContribution } from '../../xpert-project/pipeline/runtime/pipeline-builtin-adapters'
import { AgentPluginModule } from '../agent-plugin.module'
import { AgentPluginInstallationsService } from '../installations/agent-plugin-installations.service'
import { AgentProjectEvidence } from './project-evidence.service'
import { AgentProjectPipelineContribution } from './project-pipeline.contribution'
import { AgentProjectRuntime } from './project-runtime.service'
import { AgentProjectSubject } from './project-subject'
import { agentProjectStageAdapters } from './project-stage.adapters'
import { agentProjectDescriptors } from './project-app-descriptors'

describe('Agent Plugin pipeline registration', () => {
    const modules: TestingModule[] = []
    afterEach(async () => {
        await Promise.all(modules.splice(0).map((module) => module.close()))
    })

    async function harness(includeArtifacts = true) {
        const registered: unknown = Reflect.getMetadata(MODULE_METADATA.PROVIDERS, AgentPluginModule)
        if (!Array.isArray(registered)) throw new Error('AgentPluginModule providers are missing')
        const access = { assertEdit: jest.fn().mockResolvedValue(undefined) }
        const module = await Test.createTestingModule({
            imports: [DiscoveryModule],
            providers: [
                ...[
                    AgentProjectRuntime,
                    AgentProjectSubject,
                    AgentProjectEvidence,
                    AgentProjectPipelineContribution,
                    ...agentProjectStageAdapters
                ].filter((provider) => registered.includes(provider)),
                { provide: AgentPipelineTemplateResources, useValue: {} },
                StrategyBus,
                ProjectPipelineContributionRegistry,
                ProjectPipelineRuntimeAdapterRegistry,
                { provide: AgentPluginInstallationsService, useValue: {} },
                { provide: ProjectAccessRuntimeService, useValue: access },
                { provide: QueryBus, useValue: {} },
                { provide: CommandBus, useValue: {} },
                ...(includeArtifacts ? [{ provide: ArtifactsService, useValue: {} }] : [])
            ]
        }).compile()
        modules.push(module)
        await module.init()
        return {
            module,
            access,
            contributions: module.get(ProjectPipelineContributionRegistry),
            adapters: module.get(ProjectPipelineRuntimeAdapterRegistry)
        }
    }

    it('declares Artifact access explicitly and keeps Agent Plugin descriptors out of generic Pipeline metadata', () => {
        expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, AgentPluginModule)).toContain(ArtifactsModule)
        expect(Reflect.getMetadata(MODULE_METADATA.EXPORTS, ArtifactsModule)).toContain(ArtifactsService)
        const builtin = new ProjectPipelineBuiltinContribution()
        for (const descriptor of agentProjectDescriptors) {
            expect(builtin.descriptors).not.toContainEqual(expect.objectContaining({ ref: descriptor.ref }))
        }
    })

    it('discovers the contribution and runtime adapters from the declared host providers', async () => {
        const { module, contributions, adapters } = await harness()
        const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
        expect(contributions.listForActor(actor)).toEqual([
            { key: 'platform.agent-project', configurations: [], descriptors: agentProjectDescriptors }
        ])
        expect(contributions.getRegistrationFailures()).toEqual([])
        for (const [kind, ref] of [
            ['subject', refs.subject],
            ['schema', refs.subjectSchema],
            ['schema', refs.evidenceSchema],
            ['evidence', refs.evidence],
            ['policy', refs.approval],
            ['assistant_operation', refs.initialOperation],
            ['assistant_operation', refs.operation],
            ['completion', refs.completion]
        ] as const) {
            expect(adapters.resolve(kind, ref, actor)).toMatchObject({ kind, ref })
        }
        contributions.upsert(module.get(AgentProjectPipelineContribution))
        expect(contributions.listForActor(actor)).toHaveLength(1)
    })

    it('keeps Project authorization at execution even though the adapter is registered globally', async () => {
        const { access, adapters } = await harness()
        const actor = { tenantId: randomUUID(), organizationId: randomUUID(), userId: randomUUID() }
        const context = { actor, projectId: randomUUID() }
        const subject = adapters.resolve('subject', refs.subject, actor)
        await expect(subject.resolve(context, { topic: 'Example' })).resolves.toMatchObject({
            resolverRef: refs.subject
        })
        expect(access.assertEdit).toHaveBeenCalledWith(context)
        access.assertEdit.mockRejectedValueOnce(new Error('Project access denied'))
        await expect(subject.resolve(context, {})).rejects.toThrow('Project access denied')
    })

    it('fails dependency injection when Artifact access is unavailable', async () => {
        await expect(harness(false)).rejects.toThrow('ArtifactsService')
    })
})
