import { Injectable } from '@nestjs/common'
import { zodToJsonSchema } from 'zod-to-json-schema'
import {
    agentPipelineTemplateSchema,
    checkProjectPipelineConfiguration,
    checkProjectPipelineHostCompatibility,
    projectPipelineConfigurationDeclarationSchema,
    projectPipelineConfigurationFormSchema,
    type AgentPluginAuthoringIssue,
    type ProjectPipelineConfiguration,
    type ProjectPipelineConfigurationCheck,
    type ProjectPipelineExtensionDescriptor
} from '@xpert-ai/contracts'
import {
    ProjectPipelineContributionRegistry,
    ProjectPipelineRuntimeAdapterRegistry,
    type ProjectPipelineContext,
    type ProjectPipelineRuntimeAdapter
} from '@xpert-ai/plugin-sdk'
import { ProjectAccessRuntimeService } from '../../xpert-project/services/project-access-runtime.service'
import { pipelineHostCapabilities } from '../../xpert-project/pipeline/configuration/pipeline-host-profile'
import type { PortablePlugin } from '../packages/agent-plugin-parser'
import { describePipelineIssue } from './template-diagnostics'

/** Inspects registration metadata only; validation never invokes a resolver or allocates an executor. */
@Injectable()
export class AgentPipelineTemplateValidation {
    constructor(
        private readonly access: ProjectAccessRuntimeService,
        private readonly contributions: ProjectPipelineContributionRegistry,
        private readonly adapters: ProjectPipelineRuntimeAdapterRegistry
    ) {}
    async capabilities(context: ProjectPipelineContext, schema?: 'template' | 'pipeline' | 'form') {
        await this.access.assertManage(context)
        const runtime = this.adapters.listForActor(context.actor).map(({ kind, ref }) => ({ kind, ref }))
        return {
            hostCapabilities: pipelineHostCapabilities(),
            nodeKinds: ['work', 'fork', 'join', 'router', 'human_gate', 'external_wait', 'terminal'],
            descriptors: this.contributions.listForActor(context.actor).flatMap(({ descriptors }) => descriptors),
            runtimeAdapters: runtime,
            ...(schema
                ? {
                      schema: zodToJsonSchema(
                          schema === 'template'
                              ? agentPipelineTemplateSchema
                              : schema === 'pipeline'
                                ? projectPipelineConfigurationDeclarationSchema
                                : projectPipelineConfigurationFormSchema
                      )
                  }
                : {}),
            schemaDetails:
                'Adapter schemaRefs identify registered parsers; only schemas explicitly returned here are JSON Schema definitions.',
            templateKeyFormat: 'agent-plugin:<package-name>:<component-key>',
            runtimeReadiness: 'not_checked'
        }
    }
    async check(context: ProjectPipelineContext, pkg: PortablePlugin) {
        await this.access.assertManage(context)
        const descriptors = this.contributions.listForActor(context.actor).flatMap(({ descriptors }) => descriptors)
        const available = this.adapters.listForActor(context.actor)
        const issues: AgentPluginAuthoringIssue[] = pkg.diagnostics.flatMap(({ code, component, issues }) => [
            { code, path: [component] },
            ...(issues ?? [])
        ])
        const components = [
            ...(pkg.projectApps ?? []).map((app) => ({
                key: app.declaration.key,
                file: app.declaration.pipeline,
                configuration: app.configuration,
                dependencies: []
            })),
            ...(pkg.pipelineTemplates ?? []).map((template) => ({
                key: template.declaration.key,
                file: template.declaration.pipeline,
                configuration: template.configuration,
                dependencies: template.declaration.dependencies
            }))
        ]
        for (const component of components) {
            const configuration = component.configuration
            const checks = checkProjectPipelineConfiguration(configuration, descriptors)
            issues.push(
                ...checks.issues.map((issue) =>
                    describePipelineIssue(issue, component.file, configuration, descriptors)
                )
            )
            issues.push(
                ...checkProjectPipelineHostCompatibility(
                    configuration.template,
                    configuration.binding,
                    pipelineHostCapabilities()
                ).map((issue) => describePipelineIssue(issue, component.file, configuration, descriptors))
            )
            for (const ref of component.dependencies) {
                if (!descriptors.some((descriptor) => descriptor.ref === ref))
                    issues.push({ code: 'PIPELINE_DEPENDENCY_UNAVAILABLE', path: [component.key, 'dependencies'], ref })
            }
            issues.push(
                ...runtimeAdapterIssues(configuration, available, descriptors).map((issue) =>
                    describePipelineIssue(issue, component.file, configuration, descriptors)
                )
            )
        }
        return {
            valid: issues.length === 0,
            issues,
            runtimeReadiness: 'not_checked' as const,
            templates: (pkg.pipelineTemplates ?? []).map(({ declaration, contentDigest, configuration, form }) => ({
                declaration,
                contentDigest,
                configuration,
                form
            }))
        }
    }
}

export function runtimeAdapterIssues(
    configuration: ProjectPipelineConfiguration,
    adapters: readonly Pick<ProjectPipelineRuntimeAdapter, 'kind' | 'ref'>[],
    descriptors: readonly ProjectPipelineExtensionDescriptor[] = []
) {
    const issues: ProjectPipelineConfigurationCheck['issues'] = []
    const requireAdapter = (kind: ProjectPipelineRuntimeAdapter['kind'], ref: string, path: Array<string | number>) => {
        if (!adapters.some((adapter) => adapter.kind === kind && adapter.ref === ref))
            issues.push({ code: 'PIPELINE_RUNTIME_ADAPTER_UNAVAILABLE', path, ref })
    }
    const { template, binding } = configuration
    requireAdapter('subject', template.subjectResolverRef, ['template', 'subjectResolverRef'])
    const subject = descriptors.find(
        (descriptor) => descriptor.kind === 'subject' && descriptor.ref === template.subjectResolverRef
    )
    if (subject?.kind === 'subject')
        requireAdapter('schema', subject.outputSchemaRef, ['template', 'subjectResolverRef'])
    if (template.executionAuthority !== 'platform') return issues
    for (const [index, node] of template.nodes.entries()) {
        const path = ['template', 'nodes', index]
        for (const [port, ref] of Object.entries(node.outputPorts ?? {}))
            requireAdapter('schema', ref, [...path, 'outputPorts', port])
        if (node.kind === 'work') {
            if (node.outputSchemaRef) requireAdapter('schema', node.outputSchemaRef, [...path, 'outputSchemaRef'])
            const executor = binding.executorBindings?.[node.executorSlot]
            const kind =
                executor?.kind === 'assistant'
                    ? 'assistant_operation'
                    : executor?.kind === 'runtime_binding'
                      ? 'runtime_operation'
                      : 'operation'
            requireAdapter(kind, node.operationRef, [...path, 'operationRef'])
            requireAdapter('completion', node.completionRef, [...path, 'completionRef'])
            if (node.resourceResolverRef)
                requireAdapter('resource', node.resourceResolverRef, [...path, 'resourceResolverRef'])
        } else if (node.kind === 'router' || node.kind === 'human_gate')
            requireAdapter('policy', node.policyRef, [...path, 'policyRef'])
        else if (node.kind === 'external_wait')
            requireAdapter('subscription', node.subscriptionRef, [...path, 'subscriptionRef'])
    }
    return issues
}
